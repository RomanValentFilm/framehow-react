// All UI flows for the account/sync system. Each "open*" function returns a
// Promise that resolves when the modal closes — same pattern as lib/modals.ts.
// Higher-level flows (saveNow, project list selection, etc.) compose these.
//
// Network calls go through ./api with the bearer token from ./session.

import { autoPhoneMainView, setViewMode, scrollAnchorTo } from './view';
import { dismissNewProjectModal } from './modals';
import { hasStandIn, setStandIn, dropStandIn, beginArriving, oneArrived, endArriving, picturesArriving, arrivingFor, standInCount } from './lazyPictures';
import { api, API_BASE_URL, requestsBelongToAStep } from './api';
import { fhTrack } from './tracking';
import type { ApiError } from './api';
import {
  clearSession,
  getToken,
  getUser,
  isLoggedIn,
  loadCurrentUser,
  logout as serverLogout,
  setSession,
  setUser,
  type SessionUser,
} from './session';
import { sendWhatTheStartOwes,
  clearCurrentProject,
  getCurrentProject,
  isDirty,
  getDirtyFrameIds,
  claimStoreAsLocalWork,
  clearDirtyState,
  pushBegan,
  pushSucceeded,
  registerUnsentCheck,
  markSaved,
  isLoadInFlight, loadInFlightWhy,
  isPullIncomplete,
  isPushInFlight,
  setCloudSyncInFlight,
  registerCloudSync,
  registerCreateAndSync,
  localProjectId,
  adoptLocalProjectId,
  adoptDirtyFrameIds,
  adoptPushedFingerprints,
  registerFingerprintBridge,
  saveSoonForTheMark,
  registerHeardAtBridge,
  registerPullFn,
  registerConnectionWatch,
  dropDirtyFrame,
  setCurrentProject,
  setProjectName,
  setPullInFlight,
  setPullIncomplete,
  setProjectSwitchInFlight, isProjectSwitchInFlight, projectSwitchCount,
  openProjectToken, isAnotherProjectNow, AnotherProjectNow, retryIsCreating, fileOpenProjectAsUnsent, newLocalProjectIdentity,
  isStandingIn, holdProjectListeners, sendingStopped,
  flushSyncNow,
  cancelPendingPush,
  beginSystemAction,
  isSystemAction,
  endSystemAction,
  pendingOnDevice,
  hasUnsentWork,
  markSomethingToSend,
  registerTombstoneBridge,
  handIsBusy,
  msSinceLastStroke,
  registerProjectGone,
  registerAfterSaved,
  retryNow,
  markSaveOffered,
  standInForAnotherProject,
  withMemory,
  registerProjectAlive,
  projectIsBackFromTheDead,
  noteTheProjectIsGone,
  noteTheProjectIsAlive,
  syncHeldBecause,
  setProjectListOpen,
} from './currentProject';
import { goneForGood, makeGoneRegister, whatWentWrong } from './projectGone';
import { busyNow, busyToShow, whenQuiet } from './quietMoment';
import { trace } from './syncTrace';
import { isProvisionalName, provisionalName } from './provisionalName';
import { PIC_REF, getPicture, nameOfPicture, sentAheadFor, namesSentAhead, noteSentAhead, forgetSentAhead } from './picStore';
import { isStorageFull } from './storageMeter';
import { keepBoxesAboveTheKeyboard } from './keyboardRoom';
import { watchPencilTaps } from './penTaps';
import { frameChangedAt, versionChangedAt, frameChangedAtForSending, versionChangedAtForSending, importChangeStamps, stampChangedContent, seedContentStamps, pictureFp, strokesFp, untouchedStrip } from './changeStamps';
import { shouldSendOnlyChanges } from './pushMode';
import { tagText, readTagText } from './ids';
import { serverHasSomethingNew, whoseFrameWins, type DeviceMemory } from './sessionRules';
import { mergeDelta, lastMergeRefusal, answerIsSafeToApply, untouchedByDelta, deltaAlreadyHeld, carrySent, type MergeableTree, type SentRows } from './deltaMerge';
import { settingsForPush, adoptSettingsFromServer, applySettingsToStore, importSettingStamps, stampChangedSettings, seedSettings, forgetAnotherProjectsSettings, settingsNeedPush, reconcileRestoredSettings, captureMySettings, keepMyUnsentSettings, unsentSettingNames, settingsMemorySummary, seedSettingsAgeUnknown, type SettingItem } from './projectSettings';
import { clearDeviceOnLogout, wipeDeviceOnAccountDeletion, applySnapshotToStore, loadSnapshot, savedProjectId, savedProjectLocalKey, snapshotFromStore, givePendingItsProject, listPending, getPendingLight, isArchived, getPending, markPendingUploaded, markPendingParked, saveProjectListCache, loadProjectListCache, deletePending, deleteEveryCopyOf, recoverPending, isDeletedCopy, requestDurableStorage, clearPending } from './persistence';
import type { PendingRecord, PendingMeta } from './persistence';
import { showThreeWayConflict, showConfirm, showConfirmDefaultNo, showConfirmBothPlain, showToast, showLabelEdit } from './modals';
import { saveOpenTextEdits, saveOpenTableEdits, versionStars, inStarOrder } from './helpers';
import { closeSortMode, refreshOpenSortView, removeFrameFromSortOrders } from './sortOrder';
import { resetStoryboardState, state, useStore, bumpRenderTick, freshNeedDefinitions, DEFAULT_STRIP_DEFS, migrateNeedDefinitions, createDefaultExportMeta, blankNeeds, blankNote } from '../store/state';
import type { Frame, Stroke, Version, FrameNeedState, FrameNoteState, NeedDefinitions, BracketNodeData, ProjectType } from '../store/state';
import { clearRectsForProject } from './pdfAdjust';
import { fittingEnabled } from './fittingSwitch';
import { noteStorage, storageLineText, storageIsHigh, storageFigure as lastStorageFigure, confirmHintText } from './storageMeter';

// ---------------------------------------------------------------------------
// Device identification — persistent ID + human-readable name
// ---------------------------------------------------------------------------

function getDeviceId(): string {
  const KEY = 'fh_device_id';
  let id = localStorage.getItem(KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(KEY, id);
  }
  return id;
}

function getDeviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua) || (/Android/i.test(ua) && /Mobile/i.test(ua))) return 'Phone';
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return 'Tablet';
  return 'Desktop';
}

// ---------------------------------------------------------------------------
// Bracket tree frame-ID remapping for cloud sync
// ---------------------------------------------------------------------------

/** Deep-remap all frame IDs in a bracket tree using a lookup map. */
function remapBracketIds<T>(node: any, mapping: Map<number | string, T>): BracketNodeData | undefined {
  const inputIds = (node.inputIds || []).map((id: any) => mapping.get(id)).filter((v: any) => v != null);
  const matchedIds = (node.matchedIds || []).map((id: any) => mapping.get(id)).filter((v: any) => v != null);
  if (inputIds.length === 0 && matchedIds.length === 0) return undefined;
  const out: any = { inputIds, matchedIds };
  if (node.categoryId) out.categoryId = node.categoryId;
  if (node.categoryName) out.categoryName = node.categoryName;
  if (node.itemId) out.itemId = node.itemId;
  if (node.itemName) out.itemName = node.itemName;
  if (node.expanded) out.expanded = true;
  if (node.right) { const r = remapBracketIds(node.right, mapping); if (r) out.right = r; }
  if (node.down) { const d = remapBracketIds(node.down, mapping); if (d) out.down = d; }
  return out;
}

// ---------------------------------------------------------------------------
// Generic modal helpers
// ---------------------------------------------------------------------------

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`accountFlow: missing element #${id}`);
  return node as T;
}

function show(id: string): void {
  el(id).classList.remove('hidden');
}

function hide(id: string): void {
  el(id).classList.add('hidden');
}

function setText(id: string, text: string): void {
  el(id).textContent = text;
}

function setVisible(id: string, visible: boolean): void {
  el(id).style.display = visible ? '' : 'none';
}

function focusFirstInput(modalId: string): void {
  // setTimeout 0 lets the unhide reflow before focus moves.
  setTimeout(() => {
    const input = el(modalId).querySelector<HTMLInputElement | HTMLSelectElement>('input, select');
    if (input) input.focus();
  }, 0);
}

function asMessage(e: unknown, fallback: string): string {
  const err = e as ApiError | undefined;
  return err?.message ?? fallback;
}

function isOnIOS(): boolean {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes('Mac') && navigator.maxTouchPoints > 1);
}

// ---------------------------------------------------------------------------
// Project name modal
// ---------------------------------------------------------------------------

function openProjectNameModal(initial: string = '', words?: { title: string; yes: string; no: string }): Promise<string | null> {
  const input = el<HTMLInputElement>('projectNameInput');
  const errorEl = el('projectNameError');
  input.value = initial;
  errorEl.textContent = '';
  // (the same box asks two things: SAVE pressed, and leaving an unnamed project)
  const titleEl = document.querySelector<HTMLElement>('#projectNameModal h2');
  if (titleEl) titleEl.textContent = words?.title ?? 'Name this project';
  el('projectNameContinue').textContent = words?.yes ?? 'Continue';
  el('projectNameCancel').textContent = words?.no ?? 'Cancel';
  show('projectNameModal');
  focusFirstInput('projectNameModal');

  return new Promise((resolve) => {
    const cont = el<HTMLButtonElement>('projectNameContinue');
    const cancel = el<HTMLButtonElement>('projectNameCancel');
    function cleanup(result: string | null): void {
      cont.onclick = null;
      cancel.onclick = null;
      input.onkeydown = null;
      hide('projectNameModal');
      resolve(result);
    }
    cont.onclick = () => {
      const name = input.value.trim();
      if (name.length === 0) {
        errorEl.textContent = 'Please enter a name.';
        return;
      }
      cleanup(name);
    };
    cancel.onclick = () => cleanup(null);
    input.onkeydown = (e) => {
      if (e.key === 'Enter') cont.click();
      if (e.key === 'Escape') cancel.click();
    };
  });
}

/**
 * LEAVING A PROJECT THAT HAS NO NAME: ASKED ONCE FOR ONE (Roman, 13 Nov:
 * "people are used to being asked if they should save their work"). Asked when
 * the person really leaves — another project picked from the list, or a new
 * one begun — and only when the project has work in it and no name of its own
 * (none, or the app's "Untitled 13 Nov 15:38").
 *   SAVE     → it carries that name from here on, and goes up under it.
 *   NOT NOW  → nothing changes: it is, or becomes, "Untitled …". Nothing lost.
 * Either way the person goes on to where they were going.
 */
export async function nameItBeforeLeaving(): Promise<void> {
  const cp = getCurrentProject();
  const s = state();
  if (s.frames.length === 0) return;
  if (cp.name && !isProvisionalName(cp.name)) return;
  const worked = !!cp.projectId || cp.dirty || isDirty()      // (isDirty: any change at all — a shot renamed counts, run 728)
    || s.frames.some((f) => !!f.src || (f.strokes?.length ?? 0) > 0 || !!f.textContent);
  if (!worked) return;
  const name = await openProjectNameModal('', { title: 'Name this project', yes: 'SAVE', no: 'NOT NOW' });
  if (!name) { trace('leaving an unnamed project: NOT NOW — it is, or becomes, "Untitled …"'); return; }
  setProjectName(name);
  trace(`leaving an unnamed project: named "${name}" — it goes up under that name`);
  // A PROJECT THAT IS ALREADY UP THERE AS "Untitled …" IS RENAMED NOW, before
  // it leaves the screen (run 729: the name was set here and never sent — a
  // name alone did not count as something to send). One never yet on the
  // server is created under this name when it is filed (uploadUnsentCopies).
  if (getCurrentProject().projectId && isLoggedIn() && navigator.onLine) {
    markSomethingToSend();
    try { await flushSyncNow(); } catch { /* it is filed with its name by the opening that follows */ }
    for (let i = 0; i < 50 && isPushInFlight(); i++) await new Promise((r) => setTimeout(r, 200));
  }
}

// ---------------------------------------------------------------------------
// Account modal (signup / login toggle)
// ---------------------------------------------------------------------------

type AccountMode = 'signup' | 'login';

interface AccountResult {
  user: SessionUser;
  token: string;
}

export function openAccountModal(initialMode: AccountMode = 'signup'): Promise<AccountResult | null> {
  let mode: AccountMode = initialMode;
  const titleEl = el('accountTitle');
  const hintEl = el('accountHint');
  const submit = el<HTMLButtonElement>('accountSubmit');
  const toggle = el<HTMLButtonElement>('accountToggle');
  const toggleTop = el<HTMLButtonElement>('accountToggleTop');
  const topToggleWrap = el('accountTopToggle');
  const forgot = el<HTMLButtonElement>('accountForgot');
  const cancel = el<HTMLButtonElement>('accountCancel');
  const errorEl = el('accountError');
  const nameInput = el<HTMLInputElement>('accountName');
  const emailInput = el<HTMLInputElement>('accountEmail');
  const passInput = el<HTMLInputElement>('accountPassword');
  const profSelect = el<HTMLSelectElement>('accountProfession');
  const termsBox = el<HTMLInputElement>('accountTerms');
  const newsBox = el<HTMLInputElement>('accountNews');
  wirePasswordEye('accountPassword', 'accountPasswordEye', 'accountPasswordEyeSlash');
  wireLegalLinks();

  function switchMode(): void {
    mode = mode === 'signup' ? 'login' : 'signup';
    applyMode();
  }

  function applyMode(): void {
    if (mode === 'signup') {
      titleEl.textContent = 'Create your account';
      hintEl.textContent = 'A free account lets you save and edit on any device.';
      submit.textContent = 'Create account';
      passInput.autocomplete = 'new-password';
      toggle.textContent = 'Already have an account? Log in';
      setVisible('accountRowName', true);
      setVisible('accountRowProfession', true);
      setVisible('accountRowTerms', true);
      setVisible('accountRowNews', true);
      setVisible('accountRowPlan', true);
      // Top toggle hidden in signup; bottom toggle visible
      topToggleWrap.style.display = 'none';
      toggle.style.display = '';
    } else {
      titleEl.textContent = 'Log in';
      hintEl.textContent = 'Log in to access your projects on any device.';
      submit.textContent = 'Log in';
      passInput.autocomplete = 'current-password';
      toggle.textContent = 'New here? Create an account';
      setVisible('accountRowName', false);
      setVisible('accountRowProfession', false);
      setVisible('accountRowTerms', false);      // logging in agrees to nothing new
      setVisible('accountRowNews', false);
      setVisible('accountRowPlan', false);       // (19 Nov) the plan line is for creating an account
      // Top toggle visible in login; bottom toggle hidden
      topToggleWrap.style.display = '';
      toggle.style.display = 'none';
    }
    errorEl.textContent = '';
  }

  nameInput.value = '';
  emailInput.value = '';
  passInput.value = '';
  profSelect.value = '';
  termsBox.checked = false;
  newsBox.checked = false;
  applyMode();
  show('accountModal');
  focusFirstInput('accountModal');

  return new Promise((resolve) => {
    let resolved = false;
    function finish(result: AccountResult | null): void {
      if (resolved) return;
      resolved = true;
      submit.onclick = null;
      toggle.onclick = null;
      toggleTop.onclick = null;
      forgot.onclick = null;
      cancel.onclick = null;
      hide('accountModal');
      resolve(result);
    }

    submit.onclick = async () => {
      errorEl.textContent = '';
      const email = emailInput.value.trim();
      const password = passInput.value;
      try {
        if (mode === 'signup') {
          const name = nameInput.value.trim();
          if (name.length === 0) { errorEl.textContent = 'Please enter your name.'; return; }
          if (email.length === 0) { errorEl.textContent = 'Please enter your email.'; return; }
          if (password.length < 8) { errorEl.textContent = 'Password must be at least 8 characters.'; return; }
          if (!termsBox.checked) {
            errorEl.textContent = 'Please agree to the Terms of Service to create an account.';
            return;
          }
          submit.disabled = true;
          const profession = profSelect.value || null;
          // WHEN THEY AGREED, kept with the account — that is the point of
          // asking, and the answer to "did this person accept the terms?".
          const res = await api.post<{
            user: SessionUser;
            session: { token: string; expires_at: number };
          }>('/auth/signup', { name, email, password, profession, terms_agreed_at: Date.now(), newsletter: newsBox.checked, app: `${window.location.origin}${import.meta.env.BASE_URL}`.replace(/\/+$/, '') });
          setSession(res.session.token, res.user);
          fhTrack('signup', { profession: profession || 'none' });
          finish({ user: res.user, token: res.session.token });
          // SAY THAT A MAIL IS ON ITS WAY (Roman, 10 Nov). The account was made
          // and nothing said a mail had gone out — the person learned of it in
          // the inbox, or never. With the address typed, so a typo is seen now.
          void import('./modals').then((m) => m.showImportantNote('ACCOUNT CREATED',
            `We've sent a confirmation email to ${email}. Click the link in the email to confirm your email address — it unlocks the full 500 MB of storage. Until then your account has 150 MB.`));
        } else {
          if (email.length === 0 || password.length === 0) {
            errorEl.textContent = 'Email and password are required.'; return;
          }
          submit.disabled = true;
          const res = await api.post<{
            user: SessionUser;
            session: { token: string; expires_at: number };
            restored?: boolean;
          }>('/auth/login', { email, password });
          setSession(res.session.token, res.user);
          fhTrack('login');
          // A deleted account, signed into within its seven days: it is back (A11).
          if (res.restored) showToast('Welcome back — your account and your projects are restored.');
          finish({ user: res.user, token: res.session.token });
        }
      } catch (e) {
        errorEl.textContent = asMessage(e, 'Something went wrong. Please try again.');
      } finally {
        submit.disabled = false;
      }
    };

    toggle.onclick = () => {
      switchMode();
      focusFirstInput('accountModal');
    };

    toggleTop.onclick = () => {
      switchMode();
      focusFirstInput('accountModal');
    };

    forgot.onclick = async () => {
      finish(null);
      // The box says "Check your mail." itself (9 Oct), so there is no toast
      // on top of it saying the same thing in other words.
      await openForgotModal(emailInput.value.trim());
    };

    cancel.onclick = () => finish(null);
  });
}

// ---------------------------------------------------------------------------
// Forgot / reset password
// ---------------------------------------------------------------------------

/**
 * ASK, AND WE SEND THE LINK (9 Oct).
 *
 * From 22 September this box only said where to write, because no mail had
 * ever left the server. Cloudflare now sends for framehow.com, so it asks for
 * the address again and the person fixes their own password.
 *
 * THE ANSWER IS THE SAME EITHER WAY. Whether or not there is an account for
 * that address, the box says "Check your mail." — otherwise anyone could sit
 * here and find out who is a member.
 *
 * WHICH ADDRESS THE LINK POINTS AT is settled by the server against a list it
 * holds; we only say where we are speaking from, so a dev link opens dev.
 */
export function openForgotModal(prefillEmail: string = ''): Promise<boolean> {
  const input = el<HTMLInputElement>('forgotEmail');
  const errorEl = el('forgotError');
  input.value = prefillEmail;
  errorEl.textContent = '';
  el('forgotTitle').textContent = 'Forgot your password?';
  el('forgotIntro').classList.remove('hidden');
  el('forgotRow').classList.remove('hidden');
  show('forgotModal');
  focusFirstInput('forgotModal');

  return new Promise((resolve) => {
    const close = el<HTMLButtonElement>('forgotCancel');
    const send = el<HTMLButtonElement>('forgotSend');
    // Opened again after a send: put the buttons back as they were.
    send.classList.remove('hidden');
    send.disabled = false;
    close.textContent = 'Cancel';
    function done(sent: boolean): void {
      close.onclick = null;
      send.onclick = null;
      input.onkeydown = null;
      hide('forgotModal');
      resolve(sent);
    }
    close.onclick = () => done(false);
    send.onclick = async () => {
      const email = input.value.trim();
      if (!email || !email.includes('@')) {
        errorEl.textContent = 'Please type your email address.';
        return;
      }
      errorEl.textContent = '';
      send.disabled = true;
      try {
        // The app's own address, so the link in the mail opens THIS app.
        const app = `${window.location.origin}${import.meta.env.BASE_URL}`.replace(/\/+$/, '');
        await api.post('/auth/forgot-password', { email, app });
      } catch {
        // A refusal tells us nothing worth saying: the answer must look the
        // same whether or not the address is known. The work is already done
        // on the server either way.
      }
      send.disabled = false;
      // Roman's wording, 9 Oct — this sentence and NOTHING else: it takes the
      // heading's place, in the heading's own white.
      el('forgotTitle').textContent = 'Check your mail.';
      el('forgotIntro').classList.add('hidden');
      el('forgotRow').classList.add('hidden');
      send.classList.add('hidden');
      close.textContent = 'Close';
      close.onclick = () => done(true);
    };
    input.onkeydown = (e) => { if (e.key === 'Enter') send.click(); };
  });
}

/**
 * THE TERMS AND THE PRIVACY POLICY OPEN IN A BOX (9 Oct, Roman).
 *
 * The two words in the tick-box line are real links to framehow.com, so a
 * reader without JavaScript — or a search engine — still finds the pages.
 * Here they are caught and shown in a box over the account box instead: the
 * same on every device, the half-filled form stays, nothing leaves the app.
 * The box shows the LIVE page, so the wording is changed on the site alone.
 *
 * The box sits on top of the account box: it is raised above it for as long
 * as it is open and put back when it closes, so the account box is still the
 * one in front for everything else.
 */
function wireLegalLinks(): void {
  const row = el('accountRowTerms');
  const box = el('legalModal');
  const frame = el<HTMLIFrameElement>('legalFrame');
  const title = el('legalTitle');
  const close = el<HTMLButtonElement>('legalClose');
  function open(href: string, name: string): void {
    title.textContent = name;
    frame.title = name;
    frame.src = href;
    box.style.zIndex = '500';
    show('legalModal');
    close.focus();
  }
  function shut(): void {
    hide('legalModal');
    frame.src = 'about:blank';
    box.style.zIndex = '';
  }
  row.onclick = (e) => {
    const a = (e.target as HTMLElement).closest('a[data-legal]') as HTMLAnchorElement | null;
    if (!a) return;
    e.preventDefault();
    open(a.href, a.dataset.legal ?? 'Terms');
  };
  close.onclick = shut;
  box.onclick = (e) => { if (e.target === box) shut(); };
}

/**
 * AN EYE ON A PASSWORD FIELD (9 Oct, Roman).
 *
 * One helper for every such field — the new-password box and the Create
 * account / Sign in box — so there is one behaviour to get right: hidden when
 * the box opens, readable while the eye is pressed on, hidden again after.
 */
function wirePasswordEye(inputId: string, eyeId: string, slashId: string): void {
  const input = el<HTMLInputElement>(inputId);
  const eye = el<HTMLButtonElement>(eyeId);
  const slash = document.getElementById(slashId);
  input.type = 'password';
  if (slash) slash.style.display = '';
  eye.onclick = () => {
    const shown = input.type === 'text';
    input.type = shown ? 'password' : 'text';
    if (slash) slash.style.display = shown ? '' : 'none';
    eye.setAttribute('aria-label', shown ? 'Show password' : 'Hide password');
    input.focus();
  };
}

function openResetModal(token: string): Promise<boolean> {
  const input = el<HTMLInputElement>('resetPassword');
  const errorEl = el('resetError');
  input.value = '';
  errorEl.textContent = '';
  // One field, no re-type — so it must be readable before pressing.
  wirePasswordEye('resetPassword', 'resetPasswordEye', 'resetPasswordEyeSlash');
  show('resetModal');
  focusFirstInput('resetModal');

  return new Promise((resolve) => {
    const submit = el<HTMLButtonElement>('resetSubmit');
    const cancel = el<HTMLButtonElement>('resetCancel');
    function cleanup(result: boolean): void {
      submit.onclick = null;
      cancel.onclick = null;
      hide('resetModal');
      resolve(result);
    }
    submit.onclick = async () => {
      const password = input.value;
      if (password.length < 8) { errorEl.textContent = 'Password must be at least 8 characters.'; return; }
      submit.disabled = true;
      try {
        // SIGNED IN WHEN THEY ARE DONE (9 Oct, Roman). The server hands back a
        // session with the new password, so nobody has to type what they chose
        // one second earlier. Every other device stays signed out.
        const res = await api.post('/auth/reset-password', { token, password }) as {
          user?: SessionUser | null; session?: { token: string } | null;
        };
        if (res?.session?.token && res.user) setSession(res.session.token, res.user);
        cleanup(true);
      } catch (e) {
        errorEl.textContent = asMessage(e, 'This reset link is invalid or has expired.');
      } finally {
        submit.disabled = false;
      }
    };
    cancel.onclick = () => cleanup(false);
  });
}

// ---------------------------------------------------------------------------
// Project list
// ---------------------------------------------------------------------------

export interface CloudProject {
  id: string;
  name: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  /** 'landscape' | 'portrait' | 'fitting', as the project's own record says it
   *  (the list carries it since 3 Dec; absent from an older server or an old cache). */
  kind?: string | null;
}

// ---------------------------------------------------------------------------
// YOU DELETED THIS PROJECT ALREADY (#465)
//
// The server says the project is not there. The work is still on this device,
// filed under its own key, and it is not going anywhere until the question is
// answered. Asked once at a time; dismissing it answers nothing and it comes
// back the next time a push is refused.
// ---------------------------------------------------------------------------

const _goneRegister = makeGoneRegister();

/**
 * DELETE A PROJECT ON THE SERVER — the body of the list's Delete after its two
 * confirms, lifted out so the browser tests press the same thing (#515).
 */
export async function deleteCloudProject(p: CloudProject): Promise<void> {
  await api.delete(`/projects/${encodeURIComponent(p.id)}`, getToken());
  fhTrack('project_deleted');
  p.deleted_at = Date.now();
  clearRectsForProject(p.id);
  // THE ONE YOU WERE LOOKING AT (#471).
  //
  // #470 called startFromScratch() here and it was wrong twice over.
  // startFromScratch is the "new blank project" the signpost offers — it
  // BUILDS a project, one empty frame and all, so deleting the open
  // project left an untitled project sitting there as if you had asked
  // for one. And clearCurrentProject() runs newLocalProjectIdentity(),
  // so the `localProjectId()` read on the next line was already a fresh
  // id belonging to nothing: the real device copy, filed under the OLD
  // one, survived and reappeared in the list as an offline copy.
  //
  // So: take the key FIRST, drop the copies, and let go of the project
  // without inventing another one. Nothing is filed, nothing is pushed,
  // and the project list stays in front of you to choose from.
  if (getCurrentProject().projectId === p.id) {
    const oldLocalKey = localProjectId();
    const gone = await deleteEveryCopyOf(p.id, [oldLocalKey]);
    trace(`deleted the project that was open — closed it,`
      + ` and dropped ${gone} copy(ies) from this device`);
    // AND IT MUST NOT STILL BE ON SCREEN (#472). Roman: "once you delete,
    // then the project cannot be showing anymore". So the storyboard is
    // emptied — NOT replaced by a new one, which was #470's mistake.
    // Nothing is left to draw, nothing is filed (a copy with no frames is
    // refused), and the project list is already in front, which is where
    // you choose what to open next. Zero frames is a state the app knows:
    // it is what it launches into.
    // The same three steps logout has always used to put the app back to
    // nothing — including closing a shooting order, which must not be
    // left standing over a storyboard that no longer exists.
    beginSystemAction();
    try {
      if (state().sortEditingId) closeSortMode();
      resetStoryboardState();
      clearCurrentProject();
      clearPushedFingerprints();
      // ...and the settings memory goes with it (22 Sept, run 320): left
      // standing, the next local save stamped the empty screen's default
      // names as this device's own change, made now.
      forgetAnotherProjectsSettings(null);
    } finally {
      endSystemAction();
    }
    (window as any).__fh_renderAll?.();
  }
}

/**
 * DELETE NOW (#533): the project and its pictures go at once — no 7-day window.
 * Works on a live project and on one already deleted and waiting. The server
 * keeps a picture file that another project or restore point still names.
 * The same closing steps as an ordinary delete when it is the open project.
 */
export async function deleteCloudProjectNow(p: CloudProject): Promise<void> {
  const res = await api.delete<{ ok: boolean; deleted_files: number; kept_shared: number; storage?: { used: number; limit: number } }>(
    `/projects/${encodeURIComponent(p.id)}/now`, getToken());
  trace(`delete now: "${p.name}" — ${res.deleted_files} picture file(s) gone, ${res.kept_shared} kept (named elsewhere)`);
  p.deleted_at = Date.now();
  clearRectsForProject(p.id);
  noteStorage(res.storage);
  const wasOpen = getCurrentProject().projectId === p.id;
  const oldLocalKey = wasOpen ? localProjectId() : null;
  const gone = await deleteEveryCopyOf(p.id, oldLocalKey ? [oldLocalKey] : []);
  if (gone) trace(`  dropped ${gone} copy(ies) of it from this device`);
  if (wasOpen) {
    beginSystemAction();
    try {
      if (state().sortEditingId) closeSortMode();
      resetStoryboardState();
      clearCurrentProject();
      clearPushedFingerprints();
      // ...and the settings memory goes with it (22 Sept, run 320): left
      // standing, the next local save stamped the empty screen's default
      // names as this device's own change, made now.
      forgetAnotherProjectsSettings(null);
    } finally {
      endSystemAction();
    }
    (window as any).__fh_renderAll?.();
  }
}

/** RECOVER A DELETED PROJECT — the list's Recover after its confirm (#515). */
export async function recoverCloudProject(p: CloudProject): Promise<void> {
  await api.post(`/projects/${encodeURIComponent(p.id)}/recover`, undefined, getToken());
  fhTrack('project_recovered');
  p.deleted_at = null;
}

/** MAKE A RESTORE POINT where the project is now — what opening the restore
 *  list does first, so "you are here" is in it (#515). */
export async function makeRestorePoint(projectId: string): Promise<void> {
  await api.post(`/projects/${encodeURIComponent(projectId)}/snapshots`, undefined, getToken());
}

/** The restore points the server holds for a project (#515). */
export async function listRestorePoints(projectId: string): Promise<Array<{ id: string; created_at: number; reason?: string; label?: string | null }>> {
  const res = await api.get<{ snapshots: Array<{ id: string; created_at: number; reason?: string; label?: string | null }> }>(
    `/projects/${encodeURIComponent(projectId)}/snapshots`, getToken());
  return res.snapshots;
}

/** SAVE A RESTORE POINT by hand, with a name — kept for ever until deleted (#523). */
export async function saveRestorePoint(projectId: string, label: string): Promise<void> {
  await api.post(`/projects/${encodeURIComponent(projectId)}/snapshots`, { reason: 'saved', label }, getToken());
}

/** ...and delete one the user saved (#523). */
export async function deleteRestorePoint(projectId: string, snapshotId: string): Promise<void> {
  await api.delete(`/projects/${encodeURIComponent(projectId)}/snapshots/${encodeURIComponent(snapshotId)}`, getToken());
}

/** RESTORE to a point — the modal's choice, lifted (#515). */
export async function restoreToPoint(projectId: string, snapshotId: string): Promise<void> {
  await performRestore(projectId, snapshotId);
  fhTrack('restore_point_used');
}

/**
 * CARRY ON WITH WHAT IS ON SCREEN AS A PROJECT THE SERVER HAS NEVER SEEN.
 *
 * The cloud id goes first, then everything this device remembers about what
 * the server held — otherwise the push sends a handful of changed frames and
 * leaves the rest behind. What SAVE AS NEW does on a deleted project, and the
 * one state that produced Roman's doubled "uboot" (#523): a project still
 * holding another's shots, saved as new. The simulator uses this very path.
 */
export async function carryOnAsNewProject(name: string): Promise<void> {
  const was = getCurrentProject().projectId;
  setCurrentProject({ projectId: null, name });
  forgetTheServerEverHadIt();
  if (was) projectIsBackFromTheDead(was);
  markSomethingToSend();
  await saveNow();
}

async function askAboutTheDeletedProject(projectId: string, forGood = false): Promise<void> {
  // DELETED FOR GOOD — NOTHING IS ASKED (18 Nov, Roman's WF 7: deleted with
  // Delete now on one device, still on screen in a browser, and on screen again
  // after a reload — from that browser's own copy). His rule: "if a user deletes
  // a project for good, the server knows, and if it's open on any device the
  // OPEN PROJECT list appears the moment the app checks with the server … and
  // we remove the deleted project from screen". The copy on this device goes
  // too, or a reload would bring it back; unsent work on it goes with it — it
  // is the owner's own delete, agreed.
  if (forGood) {
    // NOT WHILE AN UNSENT COPY STANDS IN (full run 810, test 39 red — my fault,
    // found before it went live). At start, and at a quiet moment later, an
    // unsent copy of ANOTHER project is put in place for a moment to be sent.
    // If that project was deleted for good, "the open project" here is the
    // stand-in — and closing it emptied the device's save of the project really
    // open: the start ended empty, the work of the open project gone from the
    // screen and from its save. The stand-in is nobody's screen. Its copy is
    // parked by the upload itself, as before (12 Oct).
    if (isStandingIn() || _uploadingCopies) {
      trace('a project deleted for good — it is an unsent copy being sent, not the project on screen: nothing is closed');
      return;
    }
    if (getCurrentProject().projectId !== projectId) {
      trace('a project deleted for good that is not the one open — nothing to close');
      return;
    }
    trace('the open project was deleted for good — it leaves the screen, the Open project list comes up');
    _goneRegister.answered(projectId);
    // THE QUESTION MAY BE STANDING THERE (Roman, 18 Nov 17:42: Delete on the
    // desktop, the phone asks; then Delete now on the desktop — and the phone
    // went on asking, over a project that had already left). It goes too.
    (await import('./modals')).dismissProjectDeleted();
    await closeTheDeletedProject(projectId);
    return;
  }
  if (!_goneRegister.shouldAsk(projectId)) return;
  // ONLY ABOUT THE PROJECT IN FRONT OF YOU (#469). The dialog talks about "this
  // project", and both its answers act on the open one — SAVE AS NEW detaches
  // it from its cloud id, DELETE drops its copies. Raised about anything else,
  // it would be asking one question and answering another.
  if (getCurrentProject().projectId !== projectId) {
    trace('a deleted project that is not the one open — not asking');
    return;
  }
  _goneRegister.asking(projectId);

  const { showProjectDeleted } = await import('./modals');
  const answer = await showProjectDeleted();

  // The dialog does not block the app. If another project was opened while it
  // stood there, the answer is about something that is no longer in front of
  // the user — so it decides nothing, and the question comes back.
  if (getCurrentProject().projectId !== projectId) {
    trace('the deleted project: another project was opened — the answer is dropped');
    _goneRegister.unanswered(projectId);
    return;
  }

  if (answer === null) {
    // Dismissed. Nothing thrown away, nothing decided — ask again next time.
    trace('the deleted project: no answer yet, the work stays on this device');
    _goneRegister.unanswered(projectId);
    return;
  }

  _goneRegister.answered(projectId);

  if (answer === 'new') {
    // Carry on in the same window, as a project the server has never seen.
    // The cloud id goes first, then everything this device remembers about
    // what the server held — otherwise the push sends a handful of changed
    // frames and leaves the rest behind.
    // YOU CHOOSE THE NAME (#470). It is becoming a different project, and the
    // old name is the name of one you deleted. Offered filled in, so it is one
    // tap to keep it.
    const wasCalled = getCurrentProject().name ?? '';
    const name = await openProjectNameModal(wasCalled);
    if (getCurrentProject().projectId !== projectId) {
      // It left the screen while the name was being typed (deleted for good).
      trace('the deleted project: it is not on screen any more — nothing is saved as new');
      return;
    }
    if (!name) {
      // Backed out of naming it. Nothing has been changed and nothing thrown
      // away — the question comes back the next time a sync is refused.
      trace('the deleted project: naming was cancelled, nothing changed');
      _goneRegister.unanswered(projectId);
      return;
    }
    trace(`the deleted project: saving it as a new one — "${name}"`);
    const oldLocalKey = localProjectId();
    await carryOnAsNewProject(name);
    // NOTHING is thrown away until the work is known to be up. If saveNow could
    // not reach the server, the copies on this device are the only copies there
    // are, and they stay.
    const now = getCurrentProject();
    if (now.projectId && now.projectId !== projectId) {
      const gone = await deleteEveryCopyOf(projectId, [oldLocalKey]);
      trace(`saved as a new project — dropped ${gone} old copy(ies) from this device`);
    } else {
      trace('saved as a new project: not up yet, so the copies on this device stay');
    }
    return;
  }

  // DELETE — EVERY copy on this device goes (#466), and the project leaves the
  // screen (#473).
  //
  // THIS BRANCH STILL HAD #470's MISTAKE IN IT. #471 and #472 mended the same
  // fault in the project list's own delete and left this one behind, and
  // Roman's log caught it within a minute:
  //
  //   14:18:22  the deleted project: dropped 1 copy(ies) from this device
  //   14:18:45  push start · online=true
  //   14:18:45    delta: 1/1 frames changed · partial=true
  //   14:18:45  push FAILED status=410
  //
  // startFromScratch() BUILDS a project — that one frame is its empty frame —
  // and it does not clear the cloud id, so the app went straight on pushing at
  // a project the server had just refused. And projectIsBackFromTheDead() had
  // cleared the mark that stops the retrying, on a project that is genuinely
  // gone.
  //
  // Take the key first, drop the copies, empty the storyboard, let go of the
  // project. The same three steps logout uses.
  await closeTheDeletedProject(projectId);
}

/** Every copy on this device goes, the storyboard empties, the list comes up. */
async function closeTheDeletedProject(projectId: string): Promise<void> {
  const oldLocalKey = localProjectId();
  const gone = await deleteEveryCopyOf(projectId, [oldLocalKey]);
  trace(`the deleted project: dropped ${gone} copy(ies) from this device`);
  beginSystemAction();
  try {
    if (state().sortEditingId) closeSortMode();
    resetStoryboardState();
    clearCurrentProject();
    clearPushedFingerprints();
  } finally {
    endSystemAction();
  }
  (window as any).__fh_renderAll?.();
  await openProjectList();
}

export async function openProjectList(startInEdit = false): Promise<void> {
  if (!isLoggedIn()) {
    await openLoginThenContinue();
    if (!isLoggedIn()) return;
  }
  const content = el('projectListContent');
  content.textContent = 'Loading…';
  show('projectListModal');
  trace(`project list: shown (${state().frames.length} shot(s) open, ${getCurrentProject().name ? `"${getCurrentProject().name}"` : 'no name'})`);

  let editMode = false;
  let projects: CloudProject[] = [];

  const editBtn = el<HTMLButtonElement>('projectListEdit');
  editBtn.textContent = 'Edit Projects';

  // THE STORAGE LINE (#533): between Edit Projects and Close, grey below
  // 80 %, red from 80 %. Drawn from the last figure at once, then from every
  // figure that arrives while the modal is open (list answer, push, Delete now).
  const storageLine = document.getElementById('projectListStorage');
  const drawStorage = (): void => {
    if (!storageLine) return;
    storageLine.textContent = storageLineText(lastStorageFigure());
    storageLine.style.color = storageIsHigh(lastStorageFigure()) ? '#d52632' : '#888';
    storageLine.style.fontWeight = storageIsHigh(lastStorageFigure()) ? '600' : '400';
    // UNTIL THE EMAIL IS CONFIRMED (9 Nov): a second line with the way to the
    // full allowance, and "Resend mail" for the one whose mail did not come.
    const hint = confirmHintText(lastStorageFigure());
    let hintEl = document.getElementById('projectListConfirmHint');
    if (!hint) { hintEl?.remove(); return; }
    if (!hintEl) {
      hintEl = document.createElement('div');
      hintEl.id = 'projectListConfirmHint';
      hintEl.style.cssText = 'font-size:11px;color:#888;text-align:center';
      (document.getElementById('projectListStorageBox') ?? storageLine.parentElement)!.appendChild(hintEl);
    }
    // THE LINK ANSWERS THE CLICK (9 Nov, Roman: "it does nothing"): the toast was
    // drawn under the list; now the toast is above everything AND the link
    // itself says "Mail sent ✓" and rests for a minute.
    if (_resendSentAt && Date.now() - _resendSentAt < 60_000) {
      hintEl.innerHTML = `${hint} · <span style="color:#81c784">Mail sent ✓</span>`;
      return;
    }
    hintEl.innerHTML = `${hint} · <button type="button" id="resendVerifyBtn" style="background:none;border:0;padding:0;color:#4fc3f7;font:inherit;cursor:pointer;text-decoration:underline">Resend mail</button>`;
    const btn = hintEl.querySelector<HTMLButtonElement>('#resendVerifyBtn')!;
    btn.onclick = () => {
      btn.disabled = true; btn.textContent = 'Sending…'; btn.style.textDecoration = 'none'; btn.style.color = '#888';
      void resendVerificationMail().then((ok) => { if (ok) _resendSentAt = Date.now(); drawStorage(); });
    };
  };
  drawStorage();
  const onStorage = (): void => drawStorage();
  window.addEventListener('fh:storage', onStorage);

  return new Promise((resolve) => {
    const closeBtn = el<HTMLButtonElement>('projectListClose');
    const newBtn = el<HTMLButtonElement>('projectListNew');
    const headerRow = newBtn.parentElement as HTMLElement;
    const title = headerRow.querySelector('h2') as HTMLElement;

    function setEditModeUI(on: boolean): void {
      editBtn.textContent = on ? 'Done' : 'Edit Projects';
      // WHILE PROJECTS ARE BEING EDITED — deleted, above all — nothing is sent,
      // fetched or redrawn behind the list (Roman, 11 Nov); Done, or closing the
      // list, lets the app catch up once. Only in Edit: a list that is merely
      // open must not hold the app's saving back (run 697 showed it would).
      setProjectListOpen(on);
      if (on) {
        editBtn.classList.add('btn-danger');
      } else {
        editBtn.classList.remove('btn-danger');
      }
      title.style.display = on ? 'none' : '';
      newBtn.style.display = on ? 'none' : '';
    }

    function cleanup(): void {
      trace('project list: closed');
      closeBtn.onclick = null;
      newBtn.onclick = null;
      editBtn.onclick = null;
      editMode = false;
      setEditModeUI(false);
      window.removeEventListener('fh:storage', onStorage);
      hide('projectListModal');
      setProjectListOpen(false);
      resolve();
    }
    closeBtn.onclick = () => {
      if (editMode) {
        editMode = false;
        setEditModeUI(false);
        renderList();
        return;
      }
      cleanup();
      if (state().frames.length === 0) {
        window.dispatchEvent(new CustomEvent('fh:open-signpost'));
      }
    };
    newBtn.onclick = async () => {
      cleanup();
      await startNewProject();
    };
    editBtn.onclick = () => {
      editMode = !editMode;
      setEditModeUI(editMode);
      renderList();
    };

    /** Open an offline copy that is already in the cloud. This replaces what
     *  you are working on, so it is a deliberate act and asks first. */
    async function onPickArchived(rec: PendingMeta): Promise<void> {
      if (editMode) return;
      const ok = await showConfirm(
        `Open the offline copy of "${rec.name || 'this project'}" from ` +
        `${formatClockTime(rec.savedAt)}?\n\n` +
        `It replaces what is currently open. The cloud version is updated only ` +
        `when this is saved.`,
      );
      if (!ok) return;
      cleanup();
      const whole = await getPending(rec.key);   // the copy itself is read only now, and only this one (12 Nov)
      if (!whole?.snapshot?.frames?.length) { showToast('That copy is empty — nothing to open.'); return; }
      if (state().sortEditingId) closeSortMode();
      putCopyInPlace(whole, rec.projectId ?? null, rec.name);
      // The user picked this version, so it wins and gets uploaded. Without
      // this the next pull replaced it with the cloud copy seconds later.
      claimStoreAsLocalWork();
      (window as any).__fh_renderAll?.();
      setViewMode(state().currentViewMode);
    }

    /** Open a project that exists only on this device. */
    async function onPickDevice(rec: PendingMeta): Promise<void> {
      if (editMode) return;
      cleanup();
      const whole = await getPending(rec.key);   // the copy itself is read only now, and only this one (12 Nov)
      if (!whole?.snapshot?.frames?.length) { showToast('That copy is empty — nothing to open.'); return; }
      if (state().sortEditingId) closeSortMode();
      // Keeps the identity this copy is already filed under. Otherwise the
      // project would be filed a second time under a fresh key, and the
      // clear-on-confirmation would remove the wrong one.
      putCopyInPlace(whole, rec.projectId ?? null, rec.name);
      claimStoreAsLocalWork();
      (window as any).__fh_renderAll?.();
      // Put it in the cloud now if we can. saveNow() creates the project and
      // uploads it; on success the device copy is dropped, never before.
      void saveNow();
    }

    /** Every re-render goes through here, so the offline entries can never be
     *  dropped by a call site that forgot to pass them — which is exactly what
     *  made them vanish when EDIT was pressed. */
    function renderList(): void {
      renderProjectList(projects, editMode, onPick, onEdit, onDelete, onRecover,
                        deviceOnly, onPickDevice, archived, onPickArchived,
                        offlineListing, onDeleteLocal, deletedCopies, onRecoverLocal,
                        onDeleteNow, onDeleteLocalNow);
    }

    /** DELETE NOW (#533): frees the project's space at once; no recovery. */
    async function onDeleteNow(p: CloudProject): Promise<void> {
      // THE LIST STAYS (Roman, 16 Nov: "the list disappears and appears again — it should stay there").
      // The question comes on top of it; the list is not taken away and brought back around it.
      // UNSENT WORK IS SAID FIRST (16 Nov). No = nothing happens, the save keeps trying.
      const unsent = unsentHere(p, deviceOnly);
      const shown = unsent?.name ?? p.name;
      if (unsent) {
        trace(`delete now asked for "${shown}" (server name "${p.name}") — this device holds unsent work of it; asking first`);
        if (!(await showConfirmDefaultNo(UNSENT_DELETE_QUESTION))) { trace('  answered No — nothing deleted'); show('projectListModal'); return; }
      }
      // TWICE, as Roman asked (21 Sept): there is no way back from this one.
      const sure = await showConfirmDefaultNo(
        `Are you sure you want to delete project "${shown}" and all its files?\n\n` +
        'This cannot be undone.',
      );
      if (!sure) { show('projectListModal'); return; }
      const ok = await showConfirmDefaultNo(`Deleting project "${shown}"?`);
      if (!ok) { show('projectListModal'); return; }
      try {
        await deleteCloudProjectNow(p);
        projects = projects.filter((x) => x.id !== p.id);
        await refreshLocalCopies();
        // NO WHITE PILL OVER THE LIST (Roman, 16 Nov: "you cannot have two modals
        // over each other"). It said '"…" deleted. Storage 463 of 500 MB · 93 %'
        // across the rows. The row is gone and the list's own storage line has
        // the new figure — that is the answer, in the box itself.
        trace(`delete now: "${p.name}" gone from the list — ${storageLineText(lastStorageFigure())}`);
      } catch (e) {
        // SAID IN THE LOG TOO (21 Sept): a toast alone left "it does not delete"
        // with nothing to trace.
        const err = e as { status?: number; code?: string; message?: string };
        trace(`delete now FAILED for "${p.name}": status=${err?.status ?? '(no response)'} ${err?.code ?? ''} ${err?.message ?? ''}`);
        showToast(asMessage(e, 'Could not delete project.'));
      }
      show('projectListModal');
      renderList();
    }

    function onPick(p: CloudProject): void {
      if (editMode) return;
      cleanup();
      void (async () => {
        if (getCurrentProject().projectId !== p.id) await nameItBeforeLeaving();
        await loadCloudProject(p);
      })();
    }

    async function onEdit(p: CloudProject): Promise<void> {
      // (the list stays; the name box comes on top of it — 16 Nov)
      const newName = await promptRenameProject(p.name);
      if (newName && newName !== p.name) {
        try {
          await api.put(`/projects/${encodeURIComponent(p.id)}`, { name: newName }, getToken());
          p.name = newName;
          // THE OPEN PROJECT TAKES THE NAME AT ONCE (15 Oct, Roman): the list
          // renamed on the server and in its own row, and the toolbar kept the
          // old name until the project was re-opened.
          if (getCurrentProject().projectId === p.id) setProjectName(newName);
        } catch (e) {
          showToast(asMessage(e, 'Could not rename project.'));
        }
      }
      show('projectListModal');
      renderList();
    }

    async function onDelete(p: CloudProject): Promise<void> {
      // THE LIST STAYS (Roman, 16 Nov: "the list disappears and appears again — it should stay there").
      // The question comes on top of it; the list is not taken away and brought back around it.
      // UNSENT WORK IS SAID FIRST (16 Nov). No = nothing happens, the save keeps trying.
      if (p.deleted_at == null && unsentHere(p, deviceOnly)) {
        trace(`delete asked for "${p.name}" — this device holds unsent work of it; asking first`);
        if (!(await showConfirmDefaultNo(UNSENT_DELETE_QUESTION))) { trace('  answered No — nothing deleted'); show('projectListModal'); return; }
      }
      const confirmed = await promptDeleteConfirm();
      if (!confirmed) { show('projectListModal'); return; }
      const accepted = await promptDeleteNotice();
      if (!accepted) { show('projectListModal'); return; }
      try {
        await deleteCloudProject(p);
        // Whatever was deleted, the offline rows on screen are now out of date.
        await refreshLocalCopies();
      } catch (e) {
        showToast(asMessage(e, 'Could not delete project.'));
      }
      show('projectListModal');
      renderList();
    }

    async function onRecover(p: CloudProject): Promise<void> {
      // THE LIST STAYS (Roman, 16 Nov: "the list disappears and appears again — it should stay there").
      // The question comes on top of it; the list is not taken away and brought back around it.
      const confirmed = await promptRecoverConfirm();
      if (!confirmed) { show('projectListModal'); return; }
      try {
        await recoverCloudProject(p);
      } catch (e) {
        showToast(asMessage(e, 'Could not recover project.'));
      }
      show('projectListModal');
      renderList();
    }

    let deviceOnly: PendingMeta[] = [];
    let archived: PendingMeta[] = [];
    let deletedCopies: PendingMeta[] = [];
    let offlineListing = false;

    /**
     * Read the device copies again from storage (#471).
     *
     * The three lists are built once when the modal opens and then kept in step
     * by hand at each call site. Deleting a project drops several records at
     * once, and nothing was re-reading them — so copies that had just been
     * deleted were still drawn, looking like old offline copies coming back
     * from nowhere. One place, one read, no bookkeeping to forget.
     */
    async function refreshLocalCopies(): Promise<void> {
      try {
        const allLocal = await listPending();
        deviceOnly = allLocal.filter((r) => !isArchived(r) && !isDeletedCopy(r));
        archived = allLocal.filter((r) => isArchived(r) && !isDeletedCopy(r));
        deletedCopies = allLocal.filter((r) => isDeletedCopy(r));
      } catch { /* storage unavailable — leave the lists as they are */ }
    }

    /** Put a deleted copy back within its 24 hours. */
    async function onRecoverLocal(rec: PendingMeta): Promise<void> {
      await recoverPending(rec.key);
      deletedCopies = deletedCopies.filter((r) => r.key !== rec.key);
      if (isArchived(rec)) archived = [...archived, rec]; else deviceOnly = [...deviceOnly, rec];
      renderList();
    }

    /** DELETE NOW on a deleted device copy (#533, Roman 21 Sept): gone from
     *  this device at once instead of after its 24 hours. Nothing in the cloud
     *  is touched. */
    async function onDeleteLocalNow(rec: PendingMeta): Promise<void> {
      const ok = await showConfirmDefaultNo(
        `Remove the deleted copy of "${rec.name || 'this project'}" from ${formatClockTime(rec.savedAt)} now?\n\n` +
        'It goes from this device at once and cannot be recovered.',
      );
      if (!ok) return;
      await clearPending(rec.key);
      trace(`deleted copy "${rec.name ?? ''}" (${rec.key.slice(0, 8)}) removed from this device now`);
      deletedCopies = deletedCopies.filter((r) => r.key !== rec.key);
      renderList();
    }

    /** Remove an offline copy the user does not want to keep. */
    async function onDeleteLocal(rec: PendingMeta): Promise<void> {
      const ok = await showConfirm(
        `Delete the offline copy of "${rec.name || 'this project'}" from ` +
        `${formatClockTime(rec.savedAt)}?\n\n` +
        (isArchived(rec)
          ? 'It is already in the cloud, so only this device copy goes.'
          : 'This work is NOT in the cloud yet. Deleting it cannot be undone.'),
      );
      if (!ok) return;
      await deletePending(rec.key);
      deviceOnly = deviceOnly.filter((r) => r.key !== rec.key);
      archived = archived.filter((r) => r.key !== rec.key);
      renderList();
    }
    void (async () => {
      try {
        // Projects that only exist on this device — made or edited offline and
        // never confirmed by the server. They belong in the same list, or the
        // user has no way to reach their own work.
        const allLocal = await listPending();
        // EVERY piece of unsent work gets its own openable row — not just
        // projects that have never been to the cloud. Work on a cloud project
        // used to appear only as a note on the cloud row, which offline is
        // dimmed and refuses to open: the work was on the device with no way
        // to reach it.
        // Deleted copies stay recoverable for 24 hours, so they are kept but
        // only shown while the list is in Edit mode — same as a deleted project.
        deviceOnly = allLocal.filter((r) => !isArchived(r) && !isDeletedCopy(r));
        archived = allLocal.filter((r) => isArchived(r) && !isDeletedCopy(r));
        deletedCopies = allLocal.filter((r) => isDeletedCopy(r));
        const res = await api.get<{ projects: CloudProject[]; storage?: { used: number; limit: number } }>('/projects', getToken());
        // A FITTING IS NOT SHOWN IN FRAMEHOW'S LIST (Roman, 3 Dec) — neither its
        // row nor a copy of it on this device. Nothing is deleted: it stays on
        // the server, and a copy still goes up by itself as any copy does.
        const fittings = fittingEnabled() ? new Set<string>() : new Set(res.projects.filter((p) => p.kind === 'fitting').map((p) => p.id));
        if (fittings.size > 0) {
          trace(`project list: ${fittings.size} fitting project(s) not shown — Fitting is not part of Framehow`);
          const shown = (r: PendingMeta): boolean => !r.projectId || !fittings.has(r.projectId);
          deviceOnly = deviceOnly.filter(shown); archived = archived.filter(shown); deletedCopies = deletedCopies.filter(shown);
        }
        projects = res.projects.filter((p) => !fittings.has(p.id));
        noteStorage(res.storage);
        void saveProjectListCache(res.projects);   // so the list is not empty offline
        // Opened from STORAGE FULL: straight into Edit Projects, DELETE NOW showing.
        if (startInEdit) { editMode = true; setEditModeUI(true); }
        renderList();
      } catch (e) {
        // No connection: still show whatever is held on this device.
        if (deviceOnly.length > 0) {
          renderList();
        } else {
          content.textContent = asMessage(e, 'Could not load your projects.');
        }
      }
    })();
  });
}

// ── Project list rendering ──────────────────────────────────────────────────

/**
 * WHAT THIS DEVICE STILL HOLDS OF A PROJECT IN THE LIST (16 Nov, Roman).
 *
 * A save that the server refuses (storage full) stops whole — the new name
 * with it. The list showed the server's old name, and a project renamed on
 * this device was deleted under a name nobody recognised. So: the row carries
 * the name this device has while its save is waiting, and Delete asks first.
 */
function unsentHere(p: CloudProject, deviceOnly: ReadonlyArray<PendingMeta>): { name: string } | null {
  const open = getCurrentProject();
  if (open.projectId === p.id && hasUnsentWork(p.id)) return { name: open.name || p.name };
  const rec = deviceOnly.find((w) => w.projectId === p.id) ?? pendingOnDevice().find((w) => w.projectId === p.id);
  if (rec) return { name: rec.name || p.name };
  return hasUnsentWork(p.id) ? { name: p.name } : null;
}
const UNSENT_DELETE_QUESTION =
  'This project has work on this device that is not saved to the server yet. Delete anyway?';

function renderProjectList(
  projects: CloudProject[],
  editMode: boolean,
  onPick: (p: CloudProject) => void,
  onEdit: (p: CloudProject) => void,
  onDelete: (p: CloudProject) => void,
  onRecover: (p: CloudProject) => void,
  deviceOnly: PendingMeta[] = [],
  onPickDevice?: (rec: PendingMeta) => void,
  archived: PendingMeta[] = [],
  onPickArchived?: (rec: PendingMeta) => void,
  /** True when the cloud list could not be fetched and we are showing the
   *  last one we saw. Those rows can be read but not opened. */
  offlineListing = false,
  onDeleteLocal?: (rec: PendingMeta) => void,
  /** Copies deleted within the last 24 hours — shown greyed in Edit mode with
   *  a Recover option, exactly as a deleted project is. */
  deletedCopies: PendingMeta[] = [],
  onRecoverLocal?: (rec: PendingMeta) => void,
  /** DELETE NOW (#533): at once, no recovery — on live and on deleted rows. */
  onDeleteNow?: (p: CloudProject) => void,
  /** ...and on a deleted device copy: off this device at once. */
  onDeleteLocalNow?: (rec: PendingMeta) => void,
): void {
  const content = el('projectListContent');
  content.innerHTML = '';
  document.getElementById('projectListOfflineNote')?.classList.toggle('hidden', !offlineListing);

  // THE LIST, THE WAY ROMAN ASKED FOR IT (#409).
  //
  // Two parts. The project you have open sits on top as its own button, with
  // its own offline copies directly beneath it — they are clickable, so the
  // work you did offline this morning is one tap away and not hunted for.
  // Then the words LIST OF PROJECTS, and then everything else.
  //
  // Everything else is ALPHABETICAL by name — the old list was newest-first
  // throughout, which meant a project moved every time you touched it and was
  // never where you last saw it. Within one name it is newest first, whatever
  // that happens to be: usually the work still on this device, but the cloud
  // row if another device pushed something later. No special case for either.
  //
  // So the newest thing is always the top row of its name, and every row opens
  // itself — nothing decides for the user, the order does.
  type Row = { at: number; render: () => HTMLElement };
  const openId = getCurrentProject().projectId;

  /** One project's worth of rows, whatever kind they are. */
  type Entry = { name: string; at: number; render: () => HTMLElement };
  const entries: Entry[] = [];
  const mineNow: Entry[] = [];        // copies of the project that is open

  const nameOf = (n: string | null | undefined): string => (n || 'Unnamed project');

  const localRow = (rec: PendingMeta, archivedCopy: boolean): HTMLElement => {
    const row = document.createElement('button');
    row.type = 'button';
    // A COPY IS NOT A PROJECT (#524). Roman: rows that look the same as the
    // projects are confusing. A copy sits to the right, four-fifths wide and a
    // touch smaller — an indent under its project, saying "work waiting to go
    // up", not a second project.
    row.className = 'project-list-row project-list-copy';
    row.style.cssText = 'width:80%;margin-left:auto;padding:8px 12px;font-size:13px;';
    const name = document.createElement('span');
    name.className = 'project-list-name';
    name.textContent = rec.name || 'Unnamed project';
    if (archivedCopy) name.style.cssText = 'font-style:italic;color:#888;';
    row.appendChild(name);
    const tag = document.createElement('span');
    tag.textContent = archivedCopy ? 'offline copy — already uploaded' : 'on this device — not uploaded yet';
    tag.style.cssText = archivedCopy
      ? 'font-style:italic;color:#888;font-size:11px;margin-left:8px;'
      : 'color:#d52632;font-size:11px;margin-left:8px;';
    row.appendChild(tag);
    // When it was saved, in full — the same stamp on every row in the list.
    const when = document.createElement('span');
    when.className = 'project-list-meta project-list-when';
    when.textContent = formatSavedStamp(rec.savedAt);
    row.appendChild(when);
    if (editMode && onDeleteLocal) {
      const del = document.createElement('span');
      del.textContent = 'Delete';
      del.style.cssText = 'color:#ff6b6b;font-size:12px;margin-left:auto;cursor:pointer;';
      del.onclick = (e) => { e.stopPropagation(); onDeleteLocal(rec); };
      row.appendChild(del);
    } else {
      row.onclick = () => (archivedCopy ? onPickArchived?.(rec) : onPickDevice?.(rec));
    }
    return row;
  };

  // The open project appears TWICE on purpose: once on top as the shortcut,
  // and again down in the alphabetical list with its copies, in its proper
  // place under its own letter. The list below is the whole truth; the top is
  // only a shortcut to where you already are.
  const fileCopy = (rec: PendingMeta, render: () => HTMLElement): void => {
    const e: Entry = { name: nameOf(rec.name), at: rec.savedAt, render };
    if (openId && rec.projectId === openId) mineNow.push({ ...e });
    entries.push(e);
  };

  // COPIES ALREADY IN THE CLOUD STAY OUT OF THE LIST (#524). They are a
  // 24-hour safety net, reachable in the project's Restore modal ("offline
  // copy on this device"), and their upload made a restore point on the
  // server too. In the list they only doubled every project. Edit mode still
  // shows them, greyed, so one can be deleted by hand.
  if (editMode) for (const rec of archived) fileCopy(rec, () => localRow(rec, true));
  if (editMode) {
    for (const rec of deletedCopies) fileCopy(rec, () => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'project-list-row';
        row.style.opacity = '0.35';
        const name = document.createElement('span');
        name.className = 'project-list-name';
        name.textContent = rec.name || 'Unnamed project';
        name.style.fontStyle = 'italic';
        row.appendChild(name);
        const tag = document.createElement('span');
        tag.textContent = `deleted copy from ${formatClockTime(rec.savedAt)}`;
        tag.style.cssText = 'color:#888;font-size:11px;margin-left:8px;';
        row.appendChild(tag);
        const rec2 = document.createElement('span');
        rec2.textContent = 'Recover';
        rec2.style.cssText = 'color:#6b9aff;font-size:12px;margin-left:auto;cursor:pointer;';
        rec2.onclick = (e) => { e.stopPropagation(); onRecoverLocal?.(rec); };
        row.appendChild(rec2);
        if (onDeleteLocalNow) {
          const now = document.createElement('span');
          now.className = 'project-list-delete-now';
          now.textContent = 'Delete now';
          now.title = 'Off this device at once — no 24-hour recovery';
          now.style.cssText = 'color:#ff6b6b;font-size:12px;font-weight:600;margin-left:12px;cursor:pointer;';
          now.onclick = (e) => { e.stopPropagation(); onDeleteLocalNow(rec); };
          row.appendChild(now);
        }
        return row;
    });
  }
  // ONE ROW PER PROJECT (G10, 9 Nov, Roman: three rows for one project — "which
  // do I open?"). A copy whose project is in the cloud list is NOT a row of its
  // own any more: opening the project starts from the device copy and syncs
  // (the log says "an unsent copy of this project is on the device — starting
  // from it"), so the project row carries a note and that is all. A copy
  // whose project is not in the list — never saved, or gone from the server —
  // keeps its own row: it is the only way to that work.
  const cloudIds = new Set(projects.filter((p) => !p.deleted_at).map((p) => p.id));
  for (const rec of deviceOnly) {
    if (rec.projectId && cloudIds.has(rec.projectId)) continue;
    fileCopy(rec, () => localRow(rec, false));
  }

  if (projects.length === 0 && deviceOnly.length === 0 && archived.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'project-list-empty';
    empty.textContent = 'No saved projects yet. Click "New project" to start.';
    content.appendChild(empty);
    return;
  }
  let openRow: Entry | null = null;
  for (const p of projects) {
    const e: Entry = { name: nameOf(unsentHere(p, deviceOnly)?.name ?? p.name), at: p.updated_at || 0, render: () => cloudRow(p) };
    if (p.id === openId) openRow = { ...e };
    entries.push(e);
  }

  // The open project first, then its own copies, newest first.
  if (openRow) content.appendChild(openRow.render());
  mineNow.sort((a, b) => b.at - a.at);
  for (const e of mineNow) content.appendChild(e.render());

  // Then the heading, and then the rest.
  if (entries.length > 0) {
    const heading = document.createElement('div');
    heading.textContent = 'LIST OF PROJECTS';
    // The same white as "Open project" above it, and the same size and weight
    // (.account-card h2 — 18px/600/#fff). It is a heading of the same rank,
    // so it looks like one.
    heading.style.cssText =
      'color:#fff;font-size:18px;font-weight:600;margin:20px 0 8px;padding:0 2px;';
    content.appendChild(heading);
  }

  // By name first — the whole point, so a project stays where you last saw it.
  // Then newest first inside the name, so the freshest copy is the top row.
  entries.sort((a, b) => {
    const byName = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    return byName !== 0 ? byName : b.at - a.at;
  });
  for (const e of entries) content.appendChild(e.render());

  function cloudRow(p: CloudProject): HTMLElement {
    const isDeleted = p.deleted_at != null;
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'project-list-row';
    if (isDeleted) row.style.opacity = '0.35';
    if (offlineListing) row.style.opacity = '0.45';
    const name = document.createElement('span');
    name.className = 'project-list-name';
    // The name this device has, while its save is still waiting (16 Nov).
    name.textContent = unsentHere(p, deviceOnly)?.name ?? p.name;
    row.appendChild(name);

    if (p.id === openId) {
      const nowTag = document.createElement('span');
      nowTag.textContent = 'open now';
      nowTag.style.cssText = 'color:#888;font-size:11px;margin-left:8px;';
      row.appendChild(nowTag);
    }

    // Work on this device that the server has not confirmed yet. Opening the
    // project here uploads it; opening it elsewhere would not show it.
    if (offlineListing) {
      const off = document.createElement('span');
      off.textContent = 'needs a connection to open';
      off.style.cssText = 'color:#888;font-size:11px;margin-left:8px;';
      row.appendChild(off);
    }

    // From the copies the modal just read, not the boot-time list (G10, run 608).
    const waiting = deviceOnly.find((w) => w.projectId === p.id) ?? pendingOnDevice().find((w) => w.projectId === p.id);
    if (waiting) {
      const tag = document.createElement('span');
      // It used to say "open here to upload", and opening this row does no such
      // thing — it loads the cloud copy and leaves the device copy sitting
      // there (#409). The copy has its own row now, directly above this one.
      tag.textContent = 'unsent work on this device — opens with it';
      tag.style.cssText = 'color:#d52632;font-size:11px;margin-left:8px;';
      row.appendChild(tag);
    }

    if (editMode) {
      const actions = document.createElement('span');
      actions.className = 'project-list-meta';
      actions.style.display = 'flex';
      actions.style.gap = '12px';
      const deleteNowBtn = (): HTMLElement => {
        const b = document.createElement('span');
        b.className = 'project-list-delete-now';
        b.textContent = 'Delete now';
        b.title = 'Frees its storage at once — no 7-day recovery';
        b.style.cssText = 'cursor:pointer;color:#ff6b6b;font-weight:600;';
        b.onclick = (e) => { e.stopPropagation(); onDeleteNow?.(p); };
        return b;
      };
      if (isDeleted) {
        const recoverBtn = document.createElement('span');
        recoverBtn.textContent = 'Recover';
        recoverBtn.style.cursor = 'pointer';
        recoverBtn.style.color = '#6b9aff';
        recoverBtn.onclick = (e) => { e.stopPropagation(); void onRecover(p); };
        actions.appendChild(recoverBtn);
        if (onDeleteNow) actions.appendChild(deleteNowBtn());
      } else {
        const editBtn = document.createElement('span');
        editBtn.textContent = 'Edit';
        editBtn.style.cursor = 'pointer';
        editBtn.style.color = '#6b9aff';
        editBtn.onclick = (e) => { e.stopPropagation(); void onEdit(p); };
        const delBtn = document.createElement('span');
        delBtn.textContent = 'Delete';
        delBtn.style.cursor = 'pointer';
        delBtn.style.color = '#ff6b6b';
        delBtn.onclick = (e) => { e.stopPropagation(); void onDelete(p); };
        actions.append(editBtn, delBtn);
        // ON A LIVE ROW ONLY WHEN SPACE IS SHORT (Roman, 21 Sept): two red
        // words side by side confuse. Below 80 % the row reads Edit, Delete
        // as it always did; a greyed (deleted) row always offers Delete now.
        if (onDeleteNow && storageIsHigh(lastStorageFigure())) actions.appendChild(deleteNowBtn());
      }
      row.appendChild(actions);
    } else {
      if (!isDeleted) {
        const meta = document.createElement('span');
        meta.className = 'project-list-meta project-list-when';
        // The full stamp, not "3 hours ago" (#409): the list can hold three
        // copies of one project and the user has to be able to tell which is
        // which without counting backwards.
        meta.textContent = formatSavedStamp(p.updated_at);
        row.appendChild(meta);
      }
    }
    if (!editMode) {
      row.onclick = isDeleted
        ? null
        : offlineListing
          ? () => showToast('This project is in the cloud — you need a connection to open it.')
          : () => onPick(p);
      if (isDeleted) row.style.cursor = 'default';
    }
    return row;
  }
}

// ── Confirmation dialogs ────────────────────────────────────────────────────

function promptDeleteConfirm(): Promise<boolean> {
  return new Promise((resolve) => {
    show('deleteConfirmModal');
    el<HTMLButtonElement>('deleteConfirmCancel').onclick = () => { hide('deleteConfirmModal'); resolve(false); };
    el<HTMLButtonElement>('deleteConfirmYes').onclick = () => { hide('deleteConfirmModal'); resolve(true); };
  });
}

function promptDeleteNotice(): Promise<boolean> {
  return new Promise((resolve) => {
    show('deleteNoticeModal');
    el<HTMLButtonElement>('deleteNoticeCancel').onclick = () => { hide('deleteNoticeModal'); resolve(false); };
    el<HTMLButtonElement>('deleteNoticeOk').onclick = () => { hide('deleteNoticeModal'); resolve(true); };
  });
}

function promptRecoverConfirm(): Promise<boolean> {
  return new Promise((resolve) => {
    show('recoverConfirmModal');
    el<HTMLButtonElement>('recoverConfirmNo').onclick = () => { hide('recoverConfirmModal'); resolve(false); };
    el<HTMLButtonElement>('recoverConfirmYes').onclick = () => { hide('recoverConfirmModal'); resolve(true); };
  });
}

function promptRenameProject(currentName: string): Promise<string | null> {
  return new Promise((resolve) => {
    const input = el<HTMLInputElement>('renameProjectInput');
    const errorDiv = el('renameProjectError');
    input.value = currentName;
    errorDiv.textContent = '';
    show('renameProjectModal');
    setTimeout(() => { input.focus(); input.select(); }, 50);
    el<HTMLButtonElement>('renameProjectCancel').onclick = () => { hide('renameProjectModal'); resolve(null); };
    el<HTMLButtonElement>('renameProjectSave').onclick = () => {
      const name = input.value.trim();
      if (!name) { errorDiv.textContent = 'Name cannot be empty.'; return; }
      hide('renameProjectModal');
      resolve(name);
    };
  });
}

function formatRelative(ts: number): string {
  const now = Date.now();
  const ago = Math.max(0, now - ts);
  const min = 60_000, hour = 60 * min, day = 24 * hour;
  if (ago < min) return 'just now';
  if (ago < hour) return `${Math.round(ago / min)} min ago`;
  if (ago < day) return `${Math.round(ago / hour)} hr ago`;
  return new Date(ts).toLocaleDateString();
}

/** Open a project the server holds, by its id — the same path the project list
 *  takes when you tap one. Used by the browser tests, which have no list to tap
 *  (#309). */
export async function openCloudProjectById(id: string): Promise<void> {
  const list = await api.get<{ projects: CloudProject[] }>('/projects', getToken());
  const p = (list.projects ?? []).find((x) => x.id === id);
  if (!p) throw new Error(`no project ${id} on the server`);
  await loadCloudProject(p);
}

async function loadCloudProject(p: CloudProject): Promise<void> {
  const cp = getCurrentProject();
  // NO QUESTION ANY MORE (Roman, 12 Nov: "is that a wrong model that still
  // appears somewhere? Shall we kill that one"). It used to ask "You have
  // unsaved work that will be discarded. Continue loading this project?" — from
  // the time when only one unsaved project could exist. Nothing is discarded
  // now: the project being left is sent, or filed on this device under its own
  // name (below), and stays in the project list.
  const leavingUnsent = cp.dirty && cp.projectId !== p.id;
  // The project being left, whole, as it stood — it comes back on the screen if
  // the opening fails (no line, the server down).
  let left: HeldOpenProject | null = null;

  // Show loading progress overlay
  const progressEl = document.getElementById('progressOverlay');
  const progressBar = document.getElementById('progressBar') as HTMLElement | null;
  const progressLabel = document.getElementById('progressLabel') as HTMLElement | null;
  if (progressEl) { progressEl.classList.remove('hidden'); }
  if (progressLabel) progressLabel.textContent = 'Loading project…';
  if (progressBar) progressBar.style.width = '10%';

  try {
    // 1. Flush-save current project before switching (blocking)
    await flushSyncNow();
    // A SAVE THAT IS STILL GOING UP FINISHES FIRST (12 Nov, Roman's phone 16:45).
    // flushSyncNow returns at once when a push is already running — and the
    // running one here was the creation of "Untitled 12 Nov 16:44" with its two
    // photos. WF 7 was opened over it; when the creation finished it marked ITS
    // project as the open one again, with WF 7's shots on the screen, and the
    // next fetch mixed the two. The old project's save is given up to twenty
    // seconds to finish before anything of the new one is touched.
    for (let i = 0; i < 100 && isPushInFlight(); i++) {
      if (i === 0) trace('  opening waits: the save of the project being left is still going up');
      await new Promise((r) => setTimeout(r, 200));
    }
    // TWENTY SECONDS IS POLITENESS, NOT SAFETY (Roman: "it can take longer than
    // 20 seconds to save a project, no?"). If the save is still going, the
    // project being left is filed on the device NOW, whole, under its own name
    // — and the save, when it comes back, finds another project on the screen
    // and stops (syncCurrentToServer, saveNow). What it did not get through
    // goes up from the filed copy.
    // …and a project left with work the server has not confirmed is filed too,
    // whatever the reason (no line, a refused save, never saved at all): that
    // is what makes "nothing is discarded" true by itself.
    if (isPushInFlight() || (leavingUnsent && getCurrentProject().dirty)) {
      try { await fileOpenProjectAsUnsent(); } catch { /* filed by the push's own failure path, as before */ }
    }

    // THE OLD PROJECT LEAVES THE SCREEN THE MOMENT THE NEW ONE IS CHOSEN (Roman,
    // 12 Nov: "why don't you wipe off the screen the old project in the same
    // moment when the user decides to open the new one? There can't be two
    // projects on the screen at the same time.").
    //
    // Until now the old project stayed "the open project" — and its shots, or
    // the new one's over its name — for as long as the new one's pictures took
    // to arrive: twenty seconds for a big one. Everything that says "take what
    // is on the screen as the open project's work" did the wrong thing in that
    // time; three of them were met on one day (a fetch laid over the new shots,
    // a finished save claiming the screen, the new shots filed as the old
    // project's work). And the old project's own choices stayed in force for
    // the new one where its record did not say otherwise — the camera's ratio:
    // landscape photos cut to an upright stripe in WF 7 after an upright project.
    //
    // Now: the project being left has been sent or filed (above); it is held
    // here, whole, in case the opening fails; and then the screen is empty and
    // NO project is open until the new one has arrived. The device's save is
    // not touched in between — the app closed half way comes back in the old
    // project.
    left = holdOpenProject();
    // LET NOTHING OF THE OLD PROJECT CROSS (#424): its unsent deletions, its
    // counts, its fingerprints, the tree the delta fetch folds into.
    resetProjectSyncGuards();

    if (progressBar) progressBar.style.width = '20%';
    // 2. Pause auto-sync to prevent cross-contamination during load
    setProjectSwitchInFlight(true);
    {
      const viewBefore = state().currentViewMode;      // the person stays in the view they were in
      beginSystemAction();
      try {
        resetStoryboardState();
        useStore.setState({ currentViewMode: viewBefore } as never);
        // no project is open now; a new device-only name, so nothing done from
        // here on is filed under the left project's (clearCurrentProject)
        clearCurrentProject({ keepDeviceSave: true });
      } finally {
        endSystemAction();
      }
      (window as any).__fh_renderAll?.();
    }

    // AN UNSENT COPY OF THIS PROJECT ON THIS DEVICE COMES FIRST (#522, launch
    // item 1). Work done on it with no signal, then left for another project,
    // sat on the device until its COPY was opened from the list — opening the
    // project itself loaded the server's version over it. Now the copy is put
    // in place with its memory (when each thing changed, what the server has),
    // the ordinary pull merges it with the server — newer wins per item — and
    // the push carries what is still unsent. Nothing done offline is lost by
    // opening the project the normal way.
    if (await startFromUnsentCopy(p, progressLabel)) {
      setProjectSwitchInFlight(false);
      if (progressBar) progressBar.style.width = '60%';
      try { await tryPullFromCloud(); } catch { /* the copy stands; the pull is tried again by the heartbeat */ }
      if (progressBar) progressBar.style.width = '90%';
      markSomethingToSend();
      void flushSyncNow();
      fhTrack('project_opened', { name: p.name });
      (window as any).__fh_renderAll?.();
      autoPhoneMainView();
      if (progressBar) progressBar.style.width = '100%';
      setTimeout(() => { if (progressEl) progressEl.classList.add('hidden'); }, 300);
      return;
    }

    // 3. Load new project from cloud
    if (progressLabel) progressLabel.textContent = 'Downloading…';
    const tree = await api.get<CloudProjectTree>(`/projects/${encodeURIComponent(p.id)}/sync`, getToken());
    if (progressBar) progressBar.style.width = '50%';
    if (progressLabel) progressLabel.textContent = 'Applying…';
    // Close sort-edit view if open so new project renders into visible columns
    if (state().sortEditingId) closeSortMode();
    // System action: prevent setState calls from being treated as user changes
    beginSystemAction();
    try {
      // LAZY LOADING (13 Nov): this returns when the shots are on the screen.
      // The pictures follow in the background — previews first, then the
      // sharp ones, counted by the bar along the bottom edge.
      await applyCloudTreeToStore(tree, undefined, undefined, { picturesInBackground: true });
    } finally {
      endSystemAction();
    }
    if (progressBar) progressBar.style.width = '85%';
    updateLastKnownTimestamp(tree.project.updated_at);
    takenFromServerAt = tree.project.updated_at;   // opening a project IS taking (#299)
    setCurrentProject({ projectId: p.id, name: p.name, lastSavedAt: tree.project.updated_at });
    lookForUnsentCopiesSoon(2_500);   // what was left behind goes up now (an unsaved project becomes "Untitled …", 12 Nov)
    // WHAT JUST ARRIVED IS WHAT THE SERVER HOLDS (#510, run 222). The rebuild
    // clears the record of what matches the server and, unlike a pull, opening
    // never wrote it again — "saving: 0 frame(s) remembered as matching". So
    // the next push sent every shot as changed, dated zero (this device never
    // touched them); the server refused them all as older; the forced fetch
    // took its copy; that counted as a change; and it pushed again, for ever.
    adoptFingerprintsFromStore();
    // OPENING A PROJECT IS HAVING HEARD THE SERVER (16 Nov, Roman's iPad). The
    // whole project was just fetched and put on the screen as it is — and
    // nothing wrote down "heard, up to here". So the first fetch after the
    // first save asked for the WHOLE project again, could not be told from
    // news ("pull: remote is newer (Tablet)" — its own name), rebuilt
    // everything, drew all 28 shots (0.9 s of standstill: 12:21, 13:56, 14:05,
    // 15:28) and started the pictures coming a second time. Now the opening
    // stands on what it took, as a fetch does: the next fetch asks only for
    // what changed since, and its own save coming back is known for what it is.
    holdTree(p.id, tree, true);   // (kept under this project's id — a fetch for another project does not fold into it)
    sayAppMemory('right after the opening');
    // (shots of a camera series left waiting for THIS project — the app was closed with the camera open — go onto their card now)
    window.setTimeout(() => { void (window as never as { __fh_recoverCameraSeries?: (atStart?: boolean) => Promise<void> }).__fh_recoverCameraSeries?.(false); }, 1200);
    _lastSent = null;
    clearDirtyState(); // Fresh project load — nothing dirty
    fhTrack('project_opened', { name: p.name });
    (window as any).__fh_renderAll?.();
    autoPhoneMainView();
    if (progressBar) progressBar.style.width = '100%';
    setTimeout(() => {
      if (progressEl) progressEl.classList.add('hidden');
      // Show incomplete overlay AFTER progress bar is gone
      if (isPullIncomplete()) showIncompleteLoadOverlay();
      else hideIncompleteLoadOverlay();
    }, 300);
  } catch (e) {
    if (progressEl) progressEl.classList.add('hidden');
    // THE OPENING FAILED: the project that was left comes back, as it was.
    if (left) {
      try {
        putOpenProjectBack(left);
        (window as any).__fh_renderAll?.();
        setViewMode(state().currentViewMode);
        trace(`  the opening failed (${asMessage(e, 'no answer')}) — back to "${left.cp.name ?? 'the project that was open'}", as it was`);
      } catch (e2) {
        console.error('[open project] putting the left project back', e2);
      }
    }
    showToast(asMessage(e, 'Could not load project.'));
  } finally {
    // 5. Resume auto-sync
    setProjectSwitchInFlight(false);
  }
}

/**
 * SHOTS THAT BELONG TO ANOTHER PROJECT LEAVE THIS ONE (#523).
 *
 * The server never touches a shot that lives under another project, and says
 * which. Such a shot got here by a project being saved as new while it still
 * held an old one's shots. It is dropped from this project without a deletion
 * record — it exists, untouched, where it belongs — and forgotten by the
 * unsent list and the fingerprints, so nothing tries to send it again.
 */
function dropShotsOfAnotherProject(frameIds: string[], versionIds: string[]): void {
  const s = state();
  const foreignF = new Set(frameIds);
  const foreignV = new Set(versionIds);
  const goneFids: number[] = [];
  for (const f of s.frames) {
    if (f.serverFrameId && foreignF.has(f.serverFrameId)) goneFids.push(f.id);
  }
  // Foreign VERSIONS on a shot that is ours: the version alone goes.
  let versionsGone = 0;
  if (foreignV.size > 0) {
    for (const stripId of Object.keys(s.stripVersions)) {
      const perFrame = s.stripVersions[stripId];
      if (!perFrame) continue;
      for (const fidText of Object.keys(perFrame)) {
        const fid = Number(fidText);
        if (goneFids.includes(fid)) continue;
        const vers = perFrame[fid];
        if (!vers) continue;
        const kept = vers.filter((v) => !(v.serverVersionId && foreignV.has(v.serverVersionId)));
        if (kept.length !== vers.length) {
          versionsGone += vers.length - kept.length;
          perFrame[fid] = kept.length > 0 ? kept : vers.slice(0, 1);
          if (s.activeTab[fid] !== undefined && s.activeTab[fid] >= perFrame[fid].length) s.activeTab[fid] = 0;
        }
      }
    }
  }
  if (goneFids.length === 0 && versionsGone === 0) return;
  trace(`  ${goneFids.length} shot(s) and ${versionsGone} version(s) belong to ANOTHER project — leaving this one (they are untouched there): ${frameIds.map((i) => i.slice(0, 6)).join(',') || 'none'}`);
  beginSystemAction();
  try {
    for (const fid of goneFids) {
      removeFrameFromSortOrders(fid);
      const idx = s.frames.findIndex((x) => x.id === fid);
      if (idx >= 0) s.frames.splice(idx, 1);
      delete s.versions[fid];
      delete s.activeTab[fid];
      for (const stripId of Object.keys(s.stripVersions)) delete s.stripVersions[stripId]?.[fid];
      delete s.frameNeeds[fid];
      delete s.frameNotes[fid];
    }
    if (goneFids.length > 0) {
      const gone = new Set(goneFids);
      useStore.setState({
        frames: [...s.frames],
        groups: s.groups.map((g) => ({
          ...g,
          frameIds: g.frameIds.filter((id) => !gone.has(id)),
          hiddenFrameIds: (g.hiddenFrameIds ?? []).filter((id) => !gone.has(id)),
        })),
      });
    }
    for (const id of frameIds) { dropDirtyFrame(id); forgetPushedFingerprint(id); }
  } finally {
    endSystemAction();
  }
  bumpRenderTick();
  (window as any).__fh_renderAll?.();
  // The arrangement and the lists changed by their leaving — that IS this
  // project's work, and it goes up with the next push. Unless nothing is
  // left: an empty project is never pushed, so there is nothing to send.
  if (state().frames.length > 0) markSomethingToSend();
}

/**
 * Put an unsent copy of project `p` in place — the project and its memory —
 * so the pull that follows can merge it honestly. False when there is none,
 * or it carries no memory (a copy filed by an older build: opening it from the
 * list is the way for those, as before).
 */
async function startFromUnsentCopy(p: CloudProject, progressLabel: HTMLElement | null): Promise<boolean> {
  const rec = await getPending(p.id).catch(() => null);
  if (!rec || isArchived(rec) || !rec.snapshot?.frames?.length) return false;
  const snap = rec.snapshot;
  if (!snap.contentStamps || Object.keys(snap.contentStamps).length === 0) {
    trace('  an unsent copy of this project is on the device, but without its memory — left for the list');
    return false;
  }
  trace(`  an unsent copy of this project is on the device (${new Date(rec.savedAt).toLocaleTimeString()}) — starting from it, then syncing`);
  if (progressLabel) progressLabel.textContent = 'Your unsent work first…';
  if (state().sortEditingId) closeSortMode();
  putCopyInPlace(rec, p.id, p.name);
  return true;
}

/**
 * PUT A DEVICE COPY IN PLACE, WITH ITS MEMORY (#523).
 *
 * The one way a filed copy becomes the open project — whichever door it came
 * through: opened from the project list, started from at load, or sent up at
 * boot. Two of those doors applied the copy alone and left its memory behind,
 * so every shot in it went up "@none" and lost to the server's older copy.
 * The memory is which shots are unsent, what the server last took, when each
 * shot and setting changed, what was deleted, and when we last heard.
 */
function putCopyInPlace(rec: PendingRecord, projectId: string | null, name: string | null | undefined): void {
  const snap = rec.snapshot;
  beginSystemAction();
  try {
    // Nothing of the project that was here before: not its counts (the
    // "looks empty" guard would refuse the copy's push), not its held tree,
    // not its deletions, not its fingerprints — the copy's own follow.
    resetProjectSyncGuards();
    clearDirtyState();
    lastKnownUpdatedAt = null;
    takenFromServerAt = null;
    forgetAnotherProjectsSettings(projectId);
    adoptLocalProjectId(rec.key);
    adoptDirtyFrameIds(snap.dirtyFrameIds);
    adoptPushedFingerprints(snap.pushedFingerprints);
    importSettingStamps(snap.settingStamps, projectId);
    importChangeStamps(snap.contentStamps, projectId);
    adoptHeardAt(snap.heardAt);
    adoptPendingTombstones(snap.pendingTombstones);
    applySnapshotToStore(snap);
    // A copy filed by an older build carries no memory of when its shots
    // changed: the first look is taken here, as at boot — age unknown, not
    // "changed just now", and not the last project's memory either.
    if (!snap.contentStamps || Object.keys(snap.contentStamps).length === 0) seedContentStamps(projectId);
    if (!snap.settingStamps || snap.settingStamps.length === 0) {
      // A copy with no memory dates nothing as new (22 Sept) — unless the
      // server has never seen the project, where the old seed is right.
      if (projectId) seedSettingsAgeUnknown(projectId); else seedSettings(projectId, snap.lastModified);
    } else trace(`  settings memory: restored from the copy, ${settingsMemorySummary()}`);
  } finally {
    endSystemAction();
  }
  setCurrentProject({ projectId, name: name ?? null, lastSavedAt: snap.lastModified ?? null });
}

// ---------------------------------------------------------------------------
// UNSENT COPIES OF OTHER PROJECTS GO UP BY THEMSELVES (#522, #523).
//
// Roman's day: project A open on the iPad, no signal, work on A, then a new
// project B made from scratch. Back in the office the iPad comes online with B
// on screen. B goes up (it is the open one). A's unsent copy used to wait for
// the next app start or for A to be opened from the list — "the users never
// do that, there is no need to refresh the app and the user does not know he
// has to do it". So it goes up now, the moment the device is online and B is
// sent: the copy is put in place under a notice, merged with the server and
// sent, and B is put back exactly as it was, memory and all. The desktop's old
// A hears about it on its next heartbeat.
//
// Not while a hand is on the page, not inside a shooting order, not while a
// push or fetch is running, and never while the open project still has unsent
// work of its own — that goes first, or it would be filed as a copy in turn.
// ---------------------------------------------------------------------------

let _uploadingCopies = false;
let _goesFirstTraced = 0;
const _namelessTraced = new Set<string>();
const _parkedTraced = new Set<string>();
let _copiesCheckTimer: number | null = null;
let _lastCopiesCheck = 0;

/** Ask for a look, soon. Debounced: many saves in a row make one look. */
function lookForUnsentCopiesSoon(delayMs = 2_000): void {
  if (_copiesCheckTimer !== null) window.clearTimeout(_copiesCheckTimer);
  _copiesCheckTimer = window.setTimeout(() => {
    _copiesCheckTimer = null;
    void uploadUnsentCopies('reconnect');
  }, delayMs);
}

/** Everything that makes the open project what it is on this device, so it can
 *  be put back after another project's copy has stood in its place. */
interface HeldOpenProject {
  cp: ReturnType<typeof getCurrentProject>;
  store: ReturnType<typeof useStore.getState>;
  memory: ReturnType<typeof snapshotFromStore>;
  lastKnownUpdatedAt: number | null;
  takenFromServerAt: number | null;
  lastPushedMeta: string;
  heldTree: CloudProjectTree | null;
  heldTreeProjectId: string | null;
  heardAt: number;
  lastKnownImageCount: number;
  lastKnownFrameCount: number;
  /** Where the page and the columns were scrolled — put back after the redraw. */
  scrolls: Array<[HTMLElement | null, number]>;
}

function holdOpenProject(): HeldOpenProject {
  const cp = getCurrentProject();
  return {
    cp: { ...cp },
    store: useStore.getState(),
    memory: withMemory(snapshotFromStore(cp.projectId, cp.name)),
    lastKnownUpdatedAt, takenFromServerAt,
    lastPushedMeta: _lastPushedMeta,
    heldTree: _heldTree, heldTreeProjectId: _heldTreeProjectId, heardAt: _heardAt,
    lastKnownImageCount: _lastKnownImageCount, lastKnownFrameCount: _lastKnownFrameCount,
    scrolls: [
      [null, window.scrollY],
      ...Array.from(document.querySelectorAll<HTMLElement>('[id$="Scroll"]')).map((el) => [el, el.scrollTop] as [HTMLElement, number]),
    ],
  };
}

function putOpenProjectBack(h: HeldOpenProject): void {
  const pid = h.cp.projectId ?? null;
  beginSystemAction();
  try {
    resetProjectSyncGuards();        // nothing of the copy's memory stays behind
    clearDirtyState();
    useStore.setState(h.store, true);
    adoptLocalProjectId(h.memory.localId);
    adoptDirtyFrameIds(h.memory.dirtyFrameIds);
    adoptPushedFingerprints(h.memory.pushedFingerprints ?? {});
    forgetAnotherProjectsSettings(pid);
    importSettingStamps(h.memory.settingStamps, pid);
    if (h.memory.contentStamps && Object.keys(h.memory.contentStamps).length > 0) {
      importChangeStamps(h.memory.contentStamps, pid);
    } else {
      seedContentStamps(pid);
    }
    adoptPendingTombstones(h.memory.pendingTombstones);
    _heldTree = h.heldTree; _heldTreeProjectId = h.heldTreeProjectId; _heardAt = h.heardAt;
    lastKnownUpdatedAt = h.lastKnownUpdatedAt;
    takenFromServerAt = h.takenFromServerAt;
    _lastPushedMeta = h.lastPushedMeta;
    _lastKnownImageCount = h.lastKnownImageCount;
    _lastKnownFrameCount = h.lastKnownFrameCount;
    setCurrentProject({ projectId: pid, name: h.cp.name, lastSavedAt: h.cp.lastSavedAt });
  } finally {
    endSystemAction();
  }
  // A project not yet in the cloud is unsent by definition: keep it marked so
  // the retry still creates it when its name or its minute comes (#529).
  if (!pid) markSomethingToSend();
}

let _unsentNotice: HTMLElement | null = null;
function showUnsentNotice(text: string): void {
  if (!_unsentNotice) {
    const el = document.createElement('div');
    el.id = 'unsentUploadNotice';
    el.style.cssText =
      'position:fixed;inset:0;z-index:999998;background:rgba(0,0,0,0.82);' +
      'display:flex;align-items:center;justify-content:center;' +
      'font-family:-apple-system,BlinkMacSystemFont,sans-serif;color:#fff;text-align:center;' +
      'font-size:15px;font-weight:600;touch-action:none;';
    const stop = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
    el.addEventListener('wheel', stop, { passive: false });
    el.addEventListener('touchmove', stop, { passive: false });
    document.body.appendChild(el);
    _unsentNotice = el;
  }
  _unsentNotice.textContent = text;
  _unsentNotice.style.display = 'flex';
}
function hideUnsentNotice(): void {
  if (_unsentNotice) _unsentNotice.style.display = 'none';
}

/**
 * Put every unsent copy of ANOTHER project in place, sync it, archive it — and
 * put the open project back. At start nothing is open yet, so the startup line
 * says what is happening and the store is simply emptied afterwards.
 */
// ---------------------------------------------------------------------------
// UNSENT WORK OF ANOTHER PROJECT GOES UP UNSEEN (13 Nov — G22).
//
// Roman, 12 Nov, of the black full-screen "Uploading unsent work: …": "the user
// does not need to know there is something happening in the background … what
// if that takes long … it has to happen in small portions when there is time
// for it". Agreed 13 Nov:
//
//   1. THE PICTURES FIRST, in the background, one by one, whenever there is a
//      line. Nothing on the screen, nothing held. (The slow part.)
//   2. THE REST — shots, versions, text, drawings, order — in one short step at
//      a QUIET MOMENT: nothing open, no camera, no typing or drawing, no
//      project loading, no save going up, the app in front, the screen not
//      touched for a few seconds. For that step the copy stands in for the
//      open project behind a screen that is HELD AS IT IS: nothing is drawn, no
//      curtain, no words. THREE SECONDS at most.
//   3. A TOUCH STOPS IT: at the first instant of a touch the open project is
//      put back — a few ms — and the touch goes through as any touch. Nothing
//      on the screen has moved, so nothing is lost; the step is tried again at
//      the next quiet moment.
//
// The phone keeps every picture until the whole project is confirmed. A
// picture sent more than twenty hours before its project is sent again (the
// server removes files no project names after 24 h) — see picStore.
// ---------------------------------------------------------------------------

let _lastTouchAt = Date.now();
const TOUCHES = ['pointerdown', 'touchstart', 'keydown', 'wheel'] as const;
if (typeof window !== 'undefined') {
  for (const ev of TOUCHES) window.addEventListener(ev, () => { _lastTouchAt = Date.now(); }, { capture: true, passive: true });
}
/** Nothing open, nothing moving, and the screen left alone for four seconds. */
function quietForUnseenWork(): boolean {
  return whyNotQuietForUnseenWork() === null;
}
function whyNotQuietForUnseenWork(): string | null {
  if (document.visibilityState !== 'visible') return 'the app is not in front';
  if (Date.now() - _lastTouchAt <= 4_000) return 'the screen was touched a moment ago';
  const busy = busyToShow();
  if (busy) return busy;
  if (pullInFlight || isPushInFlight() || isLoadInFlight()) return 'a save or a fetch is in the air';
  // (a copy stands in for the open project for a moment — pictures arriving
  // for the open project in that moment would find "another project" and be dropped)
  if (picturesArriving()) return 'pictures of the open project are still arriving';
  return null;
}
/** Said now and then, so a wait that does not end can be read in the log. */
let _unseenWaitSaidAt = 0;
function sayUnseenWorkWaits(n: number, why: string): void {
  if (Date.now() - _unseenWaitSaidAt < 30_000) return;
  _unseenWaitSaidAt = Date.now();
  trace(`${n} unsent copy(ies) of other projects waiting — ${why}`);
}

/** Pictures the server has REFUSED when sent ahead (too large, not a picture).
 *  They are not waited for: the copy goes up without them, and the save itself
 *  says so to the person, as it always has (13 Nov — one refused picture held
 *  its whole project on the device for ever, run 723). */
const _refusedAhead = new Set<string>();

/** The pictures a copy holds that the server has not got: name → the picture
 *  itself when the copy carries it (a small or an old-style one), else null
 *  (it lies in the device's picture store under that name). */
async function picturesACopyMustSend(snap: unknown): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const take = async (pic: unknown, r2Key: unknown): Promise<void> => {
    if (typeof pic !== 'string' || !pic || r2Key) return;
    if (pic.startsWith(PIC_REF)) out.set(pic.slice(PIC_REF.length), null);
    else if (pic.startsWith('data:')) out.set(await nameOfPicture(pic), pic);
  };
  const sn = snap as { frames?: Array<{ src?: unknown; r2Key?: unknown }>; stripVersions?: Record<string, Record<string, Array<{ bgImage?: unknown; r2Key?: unknown }>>> };
  for (const f of sn.frames ?? []) await take(f.src, f.r2Key);
  for (const strip of Object.values(sn.stripVersions ?? {})) {
    for (const vers of Object.values(strip ?? {})) for (const v of vers ?? []) await take(v.bgImage, v.r2Key);
  }
  return out;
}

/** Are all of this copy's pictures up already? */
async function copyPicturesAreUp(rec: PendingMeta): Promise<boolean> {
  const light = await getPendingLight(rec.key);
  if (!light?.snapshot) return false;
  const need = await picturesACopyMustSend(light.snapshot);
  if (need.size === 0) return true;
  const waitedFor = [...need.keys()].filter((n) => !_refusedAhead.has(n));
  if (waitedFor.length === 0) return true;
  return (await namesSentAhead(waitedFor)).size === waitedFor.length;
}

let _sendingAhead = false;
/** Step 1: the pictures of the copies, one by one, in the background. */
async function sendCopyPicturesAhead(copies: PendingMeta[]): Promise<void> {
  if (_sendingAhead) return;
  _sendingAhead = true;
  try {
    for (const rec of copies) {
      const light = await getPendingLight(rec.key);
      if (!light?.snapshot) continue;
      const need = await picturesACopyMustSend(light.snapshot);
      const up = await namesSentAhead([...need.keys()]);
      let sent = 0;
      for (const [name, carried] of need) {
        if (up.has(name) || _refusedAhead.has(name)) continue;
        const token = getToken();
        if (!token || !navigator.onLine || isStorageFull()) return;
        const src = carried ?? await getPicture(name);
        if (!src) { trace(`  a picture of "${rec.name ?? rec.key.slice(0, 8)}" is not on this device (${name.slice(0, 10)}) — it cannot be sent ahead`); continue; }
        try {
          const r = await uploadImageToR2(src, token, rec.projectId);
          await noteSentAhead(name, { ...r, project: rec.projectId ?? undefined });
          sent++;
        } catch (e) {
          const st = (e as { status?: number })?.status ?? 0;
          const full = st === 413 && (e as { code?: string })?.code === 'storage_full';
          if (st >= 400 && st < 500 && st !== 401 && st !== 403 && st !== 408 && st !== 429 && !full) {
            _refusedAhead.add(name);
            trace(`  a picture of "${rec.name ?? rec.key.slice(0, 8)}" was refused by the server (${st}) — the project goes up without waiting for it`);
            continue;
          }
          trace(`  sending pictures ahead stopped (${asMessage(e, 'no answer')}) — tried again later`);
          return;
        }
        await new Promise((r) => setTimeout(r, 60));     // one at a time, the app comes first
      }
      if (sent > 0) trace(`  ${sent} picture(s) of "${rec.name ?? rec.key.slice(0, 8)}" sent ahead, in the background`);
    }
  } catch { /* another time */ } finally {
    _sendingAhead = false;
  }
}

/** Steps 2 and 3: the copy stands in for a moment behind a held screen. */
async function sendOneCopyUnseen(rec: PendingMeta): Promise<void> {
  const pid = rec.projectId!;
  const who = rec.name ?? pid.slice(0, 8);
  const whole = await getPending(rec.key);            // read before anything is held — this can take a moment
  if (!whole?.snapshot?.frames?.length) { trace(`  unsent copy of "${who}" is not readable on this device — left as it is`); return; }
  if (!quietForUnseenWork()) return;                   // somebody came back meanwhile

  _uploadingCopies = true;
  const held = holdOpenProject();
  let back = false;
  // (what the step has in the air is STOPPED when the open project comes back
  // — a touch, the three seconds — so the open project's own save never waits
  // behind it; the step is tried again, whole, at the next quiet moment)
  const stop = new AbortController();
  const giveBack = (said: string): void => {
    if (back) return;
    back = true;
    requestsBelongToAStep(null);
    stop.abort();
    for (const ev of TOUCHES) window.removeEventListener(ev, onTouch, true);
    try { putOpenProjectBack(held); }
    catch (e) { trace(`could not put the open project back — ${asMessage(e, 'unknown fault')}`); console.error('[unsent copies] putting the open project back', e); }
    standInForAnotherProject(false);
    (window as any).__fh_screenHeld = false;
    holdProjectListeners(false);
    trace(said);
  };
  const onTouch = (): void => giveBack(`  a touch: the open project is back at once — "${who}" goes up at the next quiet moment`);
  for (const ev of TOUCHES) window.addEventListener(ev, onTouch, { capture: true, passive: true });
  (window as any).__fh_screenHeld = true;
  holdProjectListeners(true);
  standInForAnotherProject(true);
  trace(`unsent work of "${who}" goes up now, unseen — the screen is held as it is; a touch stops it`);

  const began = Date.now();
  requestsBelongToAStep(stop.signal);
  const work = (async (): Promise<'sent' | 'stopped'> => {
    putCopyInPlace(whole, pid, rec.name);
    // Take the server's newer bits first (newer wins per item), then send.
    await tryPullFromCloud();
    if (back) return 'stopped';
    markSomethingToSend();
    setCloudSyncInFlight(true);
    try { await syncCurrentToServer(pid); } finally { setCloudSyncInFlight(false); }
    if (back) return 'stopped';
    await markPendingUploaded(pid);
    await markPendingUploaded(rec.key);
    return 'sent';
  })();
  const outcome = await Promise.race([
    work.then((r) => ({ r }), (e: unknown) => ({ e })),
    new Promise<{ late: true }>((res) => setTimeout(() => res({ late: true }), 3_000)),
  ]);
  if ('late' in outcome) {
    giveBack(`  three seconds are up: the open project is back — "${who}" goes up at the next quiet moment`);
  } else if ('e' in outcome) {
    const e = outcome.e;
    if (!back && !(e instanceof AnotherProjectNow)) {
      const err = e as { status?: number; code?: string };
      if (err?.status === 404 || whatWentWrong(err?.status, err?.code) === 'gone') {
        await markPendingParked(rec.key).catch(() => { /* the next look parks it */ });
        trace(`  unsent copy of "${who}" — the server does not have this project any more (${asMessage(e, 'not found')}); PARKED on this device, not tried again`);
      } else {
        trace(`  unsent copy of "${who}" could not be sent — kept on the device (${asMessage(e, 'no answer')})`);
      }
    }
    giveBack(`  back to "${held.cp.name ?? 'the open project'}" — as it was`);
  } else {
    giveBack(outcome.r === 'sent'
      ? `  unsent work of "${who}" is in the cloud (${Date.now() - began} ms, unseen) — back to "${held.cp.name ?? 'the open project'}", as it was`
      : `  back to "${held.cp.name ?? 'the open project'}" — as it was`);
  }
  // What was left in the air finishes by itself and touches nothing (it asks
  // which project is open before it reads or writes). Nothing else of this
  // kind starts before it has.
  // …AND WHAT THE PERSON DID MEANWHILE GOES UP THEN (run 725): a change made
  // in the open project right after the touch found "a push is already
  // running" — the one left in the air — and nothing asked again when it ended.
  void work.catch(() => undefined).then(() => {
    _uploadingCopies = false;
    if (isDirty() && getCurrentProject().projectId) { trace('  the step left in the air has ended — the open project\'s own change goes up now'); void flushSyncNow(); }
  });
}

async function uploadUnsentCopies(reason: 'start' | 'reconnect'): Promise<void> {
  // (one is going up right now: looked at again when it has — not forgotten)
  if (sendingStopped()) return;                // this version was told to stop sending (the switch, 19 Nov)
  if (_uploadingCopies) { if (reason === 'reconnect') lookForUnsentCopiesSoon(3_500); return; }
  if (!isLoggedIn() || !navigator.onLine) return;
  if (reason === 'reconnect') {
    // NOT TWICE WITHIN THREE SECONDS — BUT NEVER DROPPED (13 Nov, run 724): a
    // look that came too soon was simply let go, and with it the only timer
    // that would have looked again; unsent work then waited until the next
    // save. It is put off to the end of the three seconds instead.
    const since = Date.now() - _lastCopiesCheck;
    if (since < 3_000) { lookForUnsentCopiesSoon(3_100 - since); return; }
    _lastCopiesCheck = Date.now();
    // A push or fetch in the air is WAITED FOR, not stepped back from (#525).
    // Roman's FR 1 took 55 seconds to go up because every push of the open
    // project — he kept working — sent this away to "try later". Up to ten
    // seconds of waiting here costs nothing; nothing else can start meanwhile.
    for (let i = 0; i < 50 && (pullInFlight || isPushInFlight() || isLoadInFlight()); i++) {
      await new Promise((r) => setTimeout(r, 200));
    }
    if (pullInFlight || isPushInFlight() || isLoadInFlight()) { lookForUnsentCopiesSoon(3_000); return; }
    if (handIsBusy() || state().sortEditingId) { lookForUnsentCopiesSoon(3_000); return; }
  }
  let recs: PendingMeta[] = [];
  try { recs = (await listPending()).filter((r) => !isArchived(r)); } catch { return; }
  const current = reason === 'start'
    ? await savedProjectId()
    : getCurrentProject().projectId;

  // AN UNSAVED PROJECT THAT WAS LEFT BECOMES A FULL PROJECT, "Untitled" AND ITS
  // DATE (Roman, 12 Nov: "an unsaved project should not become the short one.
  // It should become the full long one, untitled project with a date. And the
  // short ones are only copies of projects that have not been uploaded to the
  // server."). A copy with no project on the server — the person began it,
  // worked in it, and opened or began another before it was saved — is given
  // its project here: created under its own name, or "Untitled" and the time
  // of its last change. With that it goes up below like any unsent copy. Not
  // the one that is the open project right now: that one is still being
  // worked in and goes its own way (the save reminder, a minute of work).
  // Which copy is the OPEN project's own, if it has one: only an open project
  // that has no place on the server yet is filed under a device-only name.
  // (undefined = not known — a save from before 12 Nov — then nothing is created.)
  let openKey: string | null | undefined;
  if (reason === 'start') openKey = current ? null : ((await savedProjectLocalKey()) ?? undefined);
  else openKey = getCurrentProject().projectId ? null : localProjectId();
  if (openKey !== undefined) {
    const left = recs.filter((r) => !r.projectId && !r.parkedAt && !r.deletedAt && r.frames > 0 && r.stamped && r.key !== openKey);
    for (const r of left) {
      const name = r.name && r.name.trim() ? r.name : provisionalName(new Date(r.savedAt));
      try {
        const res = await api.post<{ project: { id: string } }>('/projects', { name }, getToken());
        const told = await givePendingItsProject(r.key, res.project.id, name);
        trace(`an unsaved project that was left is now "${name}" on the server (${res.project.id.slice(0, 8)})${told ? ' — its work goes up next' : ' — but its copy could not be told'}`);
      } catch (e) {
        trace(`an unsaved project that was left could not be created on the server yet (${asMessage(e, 'no answer')}) — it stays on this device`);
      }
    }
    if (left.length > 0) {
      try { recs = (await listPending()).filter((r) => !isArchived(r)); } catch { return; }
    }
  }
  // A cloud project always has a name. A copy filed without one was filed by
  // a push that failed after the project had left the screen (#524) — it is
  // another project's content under this one's id, and must never be sent.
  const nameless = recs.filter((r) => r.projectId && r.projectId !== current && !r.name);
  for (const r of nameless) {
    if (!_namelessTraced.has(r.key)) {
      _namelessTraced.add(r.key);
      trace(`a filed copy of "${r.projectId!.slice(0, 8)}" has no name — filed by a push that failed after the project left the screen; not sending it`);
    }
  }
  // A PARKED COPY IS NEVER TRIED AGAIN (12 Oct, Roman). The server has said
  // its project is gone; it waits in the project list for the person.
  const parked = recs.filter((r) => r.parkedAt && r.projectId && r.projectId !== current);
  for (const r of parked) {
    if (!_parkedTraced.has(r.key)) {
      _parkedTraced.add(r.key);
      trace(`a filed copy of "${r.name ?? r.projectId!.slice(0, 8)}" is parked — its project is gone from the server; it stays on this device, in the project list`);
    }
  }
  const copies = recs.filter((r) => r.projectId && r.projectId !== current && r.name && !r.parkedAt
    && r.frames > 0 && r.stamped);
  if (copies.length === 0) return;

  // The open project's own unsent work goes first. If it cannot, nothing else
  // is tried now — the next save asks again. A project not yet in the cloud
  // (made offline, no id) is created by the retry; its save asks for us.
  if (reason === 'reconnect' && state().frames.length > 0) {
    const open = getCurrentProject();
    // THE OPEN PROJECT GOES FIRST, NAMED OR NOT (Roman, #530). One without a
    // cloud id is created by the retry — seconds away. An UNNAMED one would
    // wait for its minute of work, and if the iPad is put down that minute
    // never comes and the copies behind it wait for ever: so at reconnect it
    // is counted as offered and goes up as "Untitled …" now.
    if (!open.projectId) {
      if (!open.name) markSaveOffered();          // → retry now, as Untitled
      if (Date.now() - _goesFirstTraced > 60_000) {
        _goesFirstTraced = Date.now();
        trace(`${copies.length} unsent copy(ies) of other projects waiting — the open project is not in the cloud yet, it goes first${open.name ? '' : ' (as Untitled)'}`);
      }
      lookForUnsentCopiesSoon(5_000);
      return;
    }
    try { await flushSyncNow(); } catch { /* unreachable — the next save asks again */ }
    for (let i = 0; i < 50 && isPushInFlight(); i++) await new Promise((r) => setTimeout(r, 200));
    if (getDirtyFrameIds().size > 0 || isPushInFlight()) {
      trace(`${copies.length} unsent copy(ies) of other projects waiting — the open project is not up yet, trying later`);
      lookForUnsentCopiesSoon(5_000);
      return;
    }
  }

  // WITH THE APP IN USE: unseen (see above). The pictures go ahead in the
  // background; the first copy whose pictures are all up takes its short step
  // at a quiet moment; then the next.
  if (reason === 'reconnect') {
    void sendCopyPicturesAhead(copies);
    let next: PendingMeta | null = null;
    for (const c of copies) { if (await copyPicturesAreUp(c)) { next = c; break; } }
    if (!next) { sayUnseenWorkWaits(copies.length, 'their pictures are still going up, in the background'); lookForUnsentCopiesSoon(5_000); return; }
    const why = whyNotQuietForUnseenWork();
    if (why) { sayUnseenWorkWaits(copies.length, `for a quiet moment (${why})`); lookForUnsentCopiesSoon(2_000); return; }
    await sendOneCopyUnseen(next);
    lookForUnsentCopiesSoon(2_500);
    return;
  }

  _uploadingCopies = true;
  const line = document.getElementById('startupLoadingLine');
  const held = null as HeldOpenProject | null;          // (at start nothing is open yet)
  standInForAnotherProject(true);
  try {
    for (const rec of copies) {
      const pid = rec.projectId!;
      const who = rec.name ?? pid.slice(0, 8);
      trace(`unsent copy of "${who}" (${new Date(rec.savedAt).toLocaleTimeString()}) — uploading it ${reason === 'start' ? 'first' : 'now, while the open project waits'}`);
      if (reason === 'start') { if (line) line.textContent = `Uploading unsent work: ${rec.name ?? 'a project'}…`; }
      else showUnsentNotice(`Uploading unsent work: ${rec.name ?? 'a project'}…`);
      if (state().sortEditingId) closeSortMode();
      // THE COPY ITSELF IS READ NOW — one whole project at a time, never all of
      // them at once (12 Nov).
      const whole = await getPending(rec.key);
      if (!whole?.snapshot?.frames?.length) { trace(`  unsent copy of "${who}" is not readable on this device — left as it is`); continue; }
      putCopyInPlace(whole, pid, rec.name);
      try {
        // Take the server's newer bits first (newer wins per item), then send.
        await tryPullFromCloud();
        markSomethingToSend();
        setCloudSyncInFlight(true);
        try { await syncCurrentToServer(pid); } finally { setCloudSyncInFlight(false); }
        await markPendingUploaded(pid);
        await markPendingUploaded(rec.key);
        trace(`  unsent copy of "${who}" is in the cloud`);
      } catch (e) {
        // THE SERVER SAYS THE PROJECT IS NOT THERE (12 Oct, Roman's iPad: a
        // copy of "Juraj", deleted in September, tried at every start, failed
        // at every start — "Project not found" — and the start ended empty).
        // 404 is the server's own answer, not a bad connection (that is status
        // 0): nothing more will come of asking again. The copy is PARKED: kept,
        // listed, never retried on its own.
        const err = e as { status?: number; code?: string };
        const gone = err?.status === 404 || whatWentWrong(err?.status, err?.code) === 'gone';
        if (gone) {
          await markPendingParked(rec.key).catch(() => { /* the next start parks it */ });
          trace(`  unsent copy of "${who}" — the server does not have this project any more (${asMessage(e, 'not found')}); PARKED on this device, not tried again`);
        } else {
          trace(`  unsent copy of "${who}" could not be sent — kept on the device (${asMessage(e, 'no answer')})`);
        }
      }
    }
  } finally {
    if (held) {
      try {
        putOpenProjectBack(held);
        (window as any).__fh_renderAll?.();
        setViewMode(state().currentViewMode);
        requestAnimationFrame(() => {
          for (const [el, top] of held.scrolls) {
            if (el) el.scrollTop = top; else window.scrollTo(0, top);
          }
        });
        trace(`back to "${held.cp.name ?? 'the open project'}" — as it was`);
      } catch (e) {
        trace(`could not put the open project back — ${asMessage(e, 'unknown fault')}`);
        console.error('[unsent copies] putting the open project back', e);
      }
      hideUnsentNotice();
    } else {
      // Leave nothing of the last copy behind for the project restored next —
      // but KEEP THE DEVICE'S SAVE of that project (12 Oct, run 364): clearing
      // the current project used to wipe it, and the start then had nothing
      // to restore and opened the list on an empty screen.
      beginSystemAction();
      try {
        resetStoryboardState();
        clearCurrentProject({ keepDeviceSave: true });
        clearPushedFingerprints();
      } finally {
        endSystemAction();
      }
      if (line) line.textContent = 'Loading…';
    }
    // AT START NOTHING IS OURS TO SAVE (12 Oct). The store was just emptied and
    // the open project is restored right after this; a local save scheduled
    // here could only write an empty project — or clear the device's save of
    // the one about to be restored. So no save is scheduled at start.
    standInForAnotherProject(false, reason !== 'start');
    _uploadingCopies = false;
  }
}

// ---------------------------------------------------------------------------
// Account settings + change password
// ---------------------------------------------------------------------------

/** THE STORAGE IN USE, IN ACCOUNT SETTINGS (Roman, 3 Dec): the words of the
 *  OPEN PROJECT box and a thin bar under them. Drawn when the box opens and
 *  again whenever the server says a new figure; nothing is shown until it has. */
function drawSettingsStorage(): void {
  const box = document.getElementById('settingsStorage');
  if (!box) return;
  const f = lastStorageFigure();
  if (!f) { box.style.display = 'none'; return; }
  const high = storageIsHigh(f);
  const text = document.getElementById('settingsStorageText');
  const fill = document.getElementById('settingsStorageFill');
  const hint = document.getElementById('settingsStorageHint');
  if (text) { text.textContent = storageLineText(f); text.classList.toggle('high', high); }
  if (fill) {
    const pct = f.limit > 0 ? Math.max(0, Math.min(100, (f.used / f.limit) * 100)) : 0;
    fill.style.width = `${pct}%`; fill.classList.toggle('high', high);
  }
  if (hint) hint.textContent = confirmHintText(f);
  box.style.display = '';
}
if (typeof window !== 'undefined') window.addEventListener('fh:storage', () => drawSettingsStorage());

export async function openAccountSettings(): Promise<void> {
  if (!isLoggedIn()) {
    await openLoginThenContinue();
    if (!isLoggedIn()) return;
  }
  const me = getUser()!;
  const nameInput = el<HTMLInputElement>('settingsName');
  const profSelect = el<HTMLSelectElement>('settingsProfession');
  const emailEl = el('settingsEmail');
  const errorEl = el('settingsError');
  const successEl = el('settingsSuccess');

  nameInput.value = me.name;
  // "Costume & Make-up Dept." is no longer offered (Roman, 3 Dec: Fitting is
  // not part of Framehow). Whoever chose it before keeps it, so the box does
  // not come up empty and a Save does not quietly take it away.
  profSelect.querySelector('option[value="costume_makeup"]')?.remove();
  if (me.profession === 'costume_makeup') {
    const o = document.createElement('option'); o.value = 'costume_makeup'; o.textContent = 'Costume & Make-up Dept.';
    profSelect.appendChild(o);
  }
  profSelect.value = me.profession ?? '';
  emailEl.textContent = me.email + (me.email_verified ? '' : '  (unverified)');
  errorEl.textContent = '';
  successEl.textContent = '';
  drawSettingsStorage();
  show('accountSettingsModal');
  // NO CURSOR IN THE NAME FIELD ON OPENING (9 Dec, Roman on the iPad, build 11):
  // the keyboard came at once, the box was cut to the room above the keys with
  // its round bottom edge on them — it looked complete, and the buttons further
  // down (password, sign out, delete) were out of sight with no hint they
  // existed. One opens this box to LOOK; the keyboard comes when a field is
  // tapped. The boxes that exist to be typed into (project name, log in, forgot
  // password) still take the cursor.

  return new Promise((resolve) => {
    const closeBtn = el<HTMLButtonElement>('settingsClose');
    const saveBtn = el<HTMLButtonElement>('settingsSave');
    const cpBtn = el<HTMLButtonElement>('settingsChangePassword');
    const logoutBtn = el<HTMLButtonElement>('settingsLogout');
    const deleteBtn = el<HTMLButtonElement>('settingsDeleteAccount');
    function cleanup(): void {
      closeBtn.onclick = null;
      saveBtn.onclick = null;
      cpBtn.onclick = null;
      logoutBtn.onclick = null;
      deleteBtn.onclick = null;
      hide('accountSettingsModal');
      resolve();
    }
    closeBtn.onclick = cleanup;
    saveBtn.onclick = async () => {
      const name = nameInput.value.trim();
      const profession = profSelect.value || null;
      if (name.length === 0) { errorEl.textContent = 'Name is required.'; return; }
      saveBtn.disabled = true;
      try {
        const res = await api.put<{ user: SessionUser }>('/user/me', { name, profession }, getToken());
        setUser(res.user);
        successEl.textContent = 'Saved.';
        errorEl.textContent = '';
        setTimeout(() => { successEl.textContent = ''; }, 2000);
      } catch (e) {
        errorEl.textContent = asMessage(e, 'Could not save changes.');
      } finally {
        saveBtn.disabled = false;
      }
    };
    // ONE WAY TO A NEW PASSWORD (9 Oct, Roman). Change password used to ask
    // for the old one and the new one here; now it opens the SAME box as
    // Forgot password, with their own address already in it — we send the link
    // and they choose the new password there. One path, one wording, and it
    // works for the person who cannot remember the old one either.
    cpBtn.onclick = async () => {
      const me = getUser();
      cleanup();
      await openForgotModal(me?.email ?? '');
    };
    logoutBtn.onclick = async () => {
      // UNSENT WORK IS SAID BEFORE LOGGING OUT (Roman, 9 Nov). The copies stay
      // on the device and go up when this account signs in here again — the
      // person should know that before they walk away from this device.
      const waiting = (await listPending()).filter((r) => !isArchived(r) && !r.deletedAt && r.projectId);
      if (waiting.length > 0) {
        const n = new Set(waiting.map((r) => r.projectId)).size;
        const { showConfirmDefaultNo } = await import('./modals');
        const go = await showConfirmDefaultNo(
          `You have unsent work on this device (${n} project${n === 1 ? '' : 's'}). It stays here and uploads when you sign in again on this device. Log out anyway?`);
        if (!go) return;
      }
      cleanup();
      await serverLogout();
      if (state().sortEditingId) closeSortMode();
      resetStoryboardState();
      clearCurrentProject();
      clearPushedFingerprints();
      // The device keeps only the unsent copies (A13b, 9 Nov).
      await clearDeviceOnLogout().catch(() => undefined);
      (window as any).__fh_renderAll?.();
      showToast('Logged out.');
    };
    deleteBtn.onclick = async () => {
      // THE WORDS MATCH WHAT HAPPENS (A11, 9 Nov). The account is kept for
      // seven days and signing in again within them brings it back; after
      // that everything is erased for good. "Cannot be undone" was untrue.
      // FIRST QUESTION: CANCEL IS THE RED ONE (Roman, 16 Nov) — the eye goes to Cancel.
      const okDelete = await showConfirmDefaultNo(
        'Delete your account? Your account and all your projects will be erased for good after 7 days. '
        + 'If you change your mind, sign in again within those 7 days and everything is restored.',
      );
      if (!okDelete) return;
      // ASKED TWICE (16 Nov, Roman: "we need two"). No red button on the second: both plain.
      const reallySure = await showConfirmBothPlain(
        'Are you sure you want to delete your account with all its content? '
        + 'If you do, your account and all its content will be deleted. '
        + 'You can recover it for 7 days by signing in with your email and password. '
        + 'After that it is deleted for good.',
      );
      if (!reallySure) return;
      try {
        await api.delete('/user/me', getToken());
        clearSession();
        if (state().sortEditingId) closeSortMode();
        resetStoryboardState();
        clearCurrentProject();
        clearPushedFingerprints();
        // Everything of the account leaves this device too (A13b, 9 Nov).
        await wipeDeviceOnAccountDeletion().catch(() => undefined);
        (window as any).__fh_renderAll?.();
        cleanup();
        showToast('Account deleted. Sign in again within 7 days to undo.');
      } catch (e) {
        errorEl.textContent = asMessage(e, 'Could not delete account.');
      }
    };
  });
}

// ---------------------------------------------------------------------------
// EMAIL CONFIRMATION (9 Nov): 150 MB until the link in the welcome mail is
// opened, the full allowance after. The link opens the app with ?verify=.
// ---------------------------------------------------------------------------
async function confirmEmailFromLink(token: string): Promise<void> {
  try {
    const res = await api.get<{ ok: boolean; email?: string; full_limit_mb?: number }>(`/auth/verify-email?token=${encodeURIComponent(token)}`, getToken() ?? undefined);
    trace('email confirmed from the link');
    const u = getUser();
    // ONLY ITS OWN ACCOUNT IS MARKED (9 Dec, Roman: he confirmed a new account on
    // the desktop where another one was signed in — the box said "your Framehow
    // account" over the wrong one, and that one was marked confirmed on the device).
    // New mails open a plain page (confirm.html); this is the link of an older mail.
    const another = !!(u && res?.email && res.email.toLowerCase() !== String(u.email ?? '').toLowerCase());
    if (another) trace('  (the link was of another account than the one signed in here — this one is left as it is)');
    if (u && !another) setUser({ ...u, email_verified: true });
    // A BOX, NOT A TOAST (9 Nov, Roman): the person has just come from their
    // mail; two seconds of toast is easy to miss. The figure follows.
    const { showImportantNote } = await import('./modals');
    const full = lastStorageFigure()?.full_limit;
    if (another) {
      await showImportantNote('EMAIL CONFIRMED',
        `${res.email} now has ${res.full_limit_mb ? `${res.full_limit_mb} MB of` : 'its full'} storage.`);
      return;
    }
    await showImportantNote('EMAIL CONFIRMED',
      `Thank you — your Framehow account now has ${full ? `${Math.round(full / 1048576)} MB of` : 'its full'} storage.`
      + (isLoggedIn() ? '' : ' Sign in to continue.'));
    void refreshStorageFigure();
  } catch (e) {
    trace(`email confirmation link refused: ${asMessage(e, '?')}`);
    const { showConfirm } = await import('./modals');
    if (!isLoggedIn()) { showToast('This confirmation link has expired. Sign in and press "Resend mail" in the project list.'); return; }
    const again = await showConfirm('This confirmation link has expired. Send a new one to your email?');
    if (again) await resendVerificationMail();
  }
}

/** When "Resend mail" last went, so the link can say so for a minute. */
let _resendSentAt = 0;

export async function resendVerificationMail(): Promise<boolean> {
  if (!isLoggedIn()) { showToast('Please sign in first.'); return false; }
  try {
    const app = `${window.location.origin}${import.meta.env.BASE_URL}`.replace(/\/+$/, '');
    const r = await api.post<{ ok: boolean; already?: boolean }>('/auth/resend-verification', { app }, getToken());
    showToast(r.already ? 'Your email is already confirmed.' : 'Confirmation mail sent — check your inbox.');
    trace(`confirmation mail ${r.already ? 'not needed — already confirmed' : 'sent again'}`);
    return true;
  } catch (e) {
    showToast(asMessage(e, 'Could not send the mail. Please try again later.'));
    return false;
  }
}

/** Ask the server for the storage figure now (after a confirmation). */
async function refreshStorageFigure(): Promise<void> {
  try {
    const r = await api.get<{ storage?: { used: number; limit: number; verified?: boolean; full_limit?: number } }>('/user/storage', getToken());
    noteStorage(r.storage);
  } catch { /* the next sync brings it */ }
}

// The old Change password box (current password + new one) was removed on
// 9 October: that button opens the Forgot password box now, so there is one
// way to a new password and it works for the person who cannot remember the
// old one either.

// ---------------------------------------------------------------------------
// Save toaster
// ---------------------------------------------------------------------------

let toasterDismissCount = 0;
/** A new unsaved project starts with a clean slate: reminded again, twice at most (#529). */
export function resetSaveToaster(): void { toasterDismissCount = 0; }
let toasterShowing = false;
/** Held back until the hand is free (10 Nov) — one wait at a time. */
let toasterWaiting = false;
let toasterRescheduleId: number | null = null;

const TOASTER_RESHOW_AFTER_LATER_MS = 15 * 60 * 1000;

export function isToasterShowing(): boolean { return toasterShowing; }

/** When the name reminder first met a project that is up but unnamed. */
const _unnamedMetAt = new Map<string, number>();

export function showSaveToaster(): void {
  // WHOSE WORK IS NOT IN THE CLOUD (#458).
  //
  // This asked for `!dirty` as well — and dirty only means "an edit has not
  // pushed yet", which is true for a second or two after EVERY change. So a
  // project that is signed in, named and saved was told to save itself, simply
  // because Roman had just touched something: "even the project is saved and
  // has a name".
  //
  // The nudge is for work that has nowhere to go: nobody signed in, or a project
  // that has never reached the cloud and so has no id. A project with an id is
  // in the cloud, and the app pushes the rest by itself.
  if (toasterShowing) return;
  if (toasterDismissCount >= 2) return;
  // …AND FOR A PROJECT THAT IS UP THERE BUT HAS NO NAME OF ITS OWN (Roman,
  // 13 Nov: "keep that first reminder, even for signed-in people … even if it's
  // uploaded already, the untitled project"). Since unnamed work goes up by
  // itself as "Untitled …" after a minute, the reminder had nothing left to say
  // to anyone signed in. It asks for the name now — once, not again after
  // fifteen minutes.
  const upButUnnamed = isLoggedIn() && getCurrentProject().projectId !== null && isProvisionalName(getCurrentProject().name);
  if (isLoggedIn() && getCurrentProject().projectId !== null && !upButUnnamed) return;
  // …BUT NOT THE MOMENT IT IS BORN (13 Nov 17:26, Roman: "I was asked
  // immediately when creating a new project to name it"). A new project can go
  // up as "Untitled" within a second (other unsent work is waiting behind it),
  // and the question came with it. It is asked a minute after the project went
  // up, as agreed — counted from the first time this reminder met it.
  if (upButUnnamed) {
    const pid = getCurrentProject().projectId!;
    const met = _unnamedMetAt.get(pid) ?? Date.now();
    _unnamedMetAt.set(pid, met);
    const left = 60_000 - (Date.now() - met);
    if (left > 0) {
      window.setTimeout(() => { if (getCurrentProject().projectId === pid) showSaveToaster(); }, left + 500);
      return;
    }
  }

  // NOT ON TOP OF WHAT THE HAND IS DOING (Roman, 10 Nov). The clock fired the
  // moment WRITE was pressed and the reminder covered the write box — the
  // write was lost. It waits for a quiet moment instead, and it DOES come:
  // waiting is not a dismissal and nothing is counted.
  if (busyToShow() || document.getElementById('updateCard')) {
    if (!toasterWaiting) {
      toasterWaiting = true;
      trace(`save reminder: waiting for a quiet moment (${busyToShow() ?? 'the update question is up'})`);
      whenQuiet(() => { toasterWaiting = false; showSaveToaster(); }, () => !document.getElementById('updateCard'));
    }
    return;
  }

  const msg = upButUnnamed
    ? 'This project has no name yet. Name it now?'
    : isOnIOS()
      ? "To edit this project on your desktop, you'll need to save it first."
      : "To edit this project on your iPad or iPhone, you'll need to save it first.";

  setText('saveToasterMsg', msg);
  show('saveToaster');
  toasterShowing = true;
  markSaveOffered();                          // waved away, it still goes up — as "Untitled …" (#524)

  const saveBtn = el<HTMLButtonElement>('saveToasterSave');
  const laterBtn = el<HTMLButtonElement>('saveToasterLater');
  // ...AND IT STEPS ASIDE if a box opens or a drawing starts while it shows —
  // it comes back when that is done. Not a dismissal either.
  const watch = window.setInterval(() => {
    if (!toasterShowing) { window.clearInterval(watch); return; }
    const why = busyNow();
    if (!why) return;
    window.clearInterval(watch);
    saveBtn.onclick = null;
    laterBtn.onclick = null;
    hide('saveToaster');
    toasterShowing = false;
    toasterWaiting = true;
    trace(`save reminder: stepping aside (${why}) — back at the next quiet moment`);
    whenQuiet(() => { toasterWaiting = false; showSaveToaster(); });
  }, 500);
  function dismiss(savedNow: boolean): void {
    window.clearInterval(watch);
    saveBtn.onclick = null;
    laterBtn.onclick = null;
    hide('saveToaster');
    toasterShowing = false;
    if (savedNow) return;
    toasterDismissCount += upButUnnamed ? 2 : 1;      // (a project that is up there is asked once)
    if (toasterDismissCount === 1) {
      if (toasterRescheduleId !== null) clearTimeout(toasterRescheduleId);
      toasterRescheduleId = window.setTimeout(() => {
        toasterRescheduleId = null;
        showSaveToaster();
      }, TOASTER_RESHOW_AFTER_LATER_MS);
    }
    // After dismissCount === 2 we leave it alone for the rest of the session.
  }
  saveBtn.onclick = async () => {
    dismiss(true);
    await saveNow({ pressed: true });
  };
  laterBtn.onclick = () => dismiss(false);
}

// ---------------------------------------------------------------------------
// High-level flows
// ---------------------------------------------------------------------------

/**
 * @param pressed true when the PERSON pressed SAVE (the button, the reminder's
 *   Save, the test door). The app calls this too — the background upload of an
 *   unnamed project names it "Untitled …" first and then saves through here —
 *   and that call must never open a box (run 364: it did, in the background,
 *   and the project never went up).
 */
export async function saveNow(opts: { pressed?: boolean } = {}): Promise<void> {
  // 0. Block save if project is still loading (pull or project switch in progress).
  //    Saving incomplete state would overwrite good data on the server.
  //    A PERSON'S SAVE WAITS INSTEAD OF BEING THROWN AWAY (15 Oct, Roman: he
  //    named a new project and pressed Save while its own "Untitled" creation
  //    was coming back from the server — refused, name gone, project still
  //    "Untitled"). A fetch takes a second or two: the save waits for it, up
  //    to fifteen seconds, and only then gives up.
  if (isLoadInFlight() && opts.pressed) {
    trace(`save waits: the project is still loading (${loadInFlightWhy()})`);
    const until = Date.now() + 15_000;
    while (isLoadInFlight() && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
    if (!isLoadInFlight()) trace('save goes ahead: the project has finished loading');
  }
  if (isLoadInFlight()) {
    trace(`save refused: the project is still loading (${loadInFlightWhy()})`);
    showToast('Project still loading…');
    return;
  }

  // 1. Ensure project name. A name the APP gave ("Untitled 12 Oct 16:05",
  //    #524/#530) is not a name the person gave: SAVE asks, box empty
  //    (Roman, 12 Oct — he pressed SAVE on a new project and was never asked).
  //    The new name travels with the sync below; nothing else to send.
  let cp = getCurrentProject();
  if (!cp.name || (opts.pressed && isProvisionalName(cp.name))) {
    const name = await openProjectNameModal();
    if (!name) return;
    setProjectName(name);
    cp = getCurrentProject();
  }

  // 2. Ensure logged in.
  if (!isLoggedIn()) {
    const result = await openAccountModal('signup');
    if (!result) return;
  }

  // THE PROJECT THIS SAVE IS FOR. Everything below waits for the server more
  // than once; if another project has become the open one in the meantime
  // (opened from the list, or a new one begun), this save stops where it is and
  // marks nothing — what it could not send stays filed on the device under its
  // own name and goes up from there (12 Nov, see loadCloudProject).
  const savedFor = openProjectToken();
  const savedForKey = localProjectId();
  const anotherIsOpenNow = (): boolean => isAnotherProjectNow(savedFor);

  // 3. Create project on server if we don't have an id yet.
  let projectId = cp.projectId;
  if (!projectId) {
    try {
      const res = await api.post<{ project: { id: string; name: string; updated_at: number } }>(
        '/projects',
        { name: cp.name },
        getToken(),
      );
      projectId = res.project.id;
      if (anotherIsOpenNow()) {
        // created on the server, but its work could not follow: the copy filed
        // on the device learns which project it belongs to, and goes up into it
        const told = await givePendingItsProject(savedForKey, projectId, cp.name).catch(() => false);
        trace(`  save stopped: another project was opened while "${cp.name}" was being created — nothing marked; its work is filed on this device${told ? ' and goes up into it' : ''}`);
        return;
      }
      markSaved(projectId);
      fhTrack('project_created', { name: cp.name, type: state().projectType });   // which kind (23 Nov)
    } catch (e) {
      // A named project the user asked to save, which cannot reach the server:
      // this is exactly the moment to explain what happens next.
      if (!navigator.onLine || e instanceof TypeError) {
        const { showImportantNote } = await import('./modals');
        await showImportantNote(
          'IMPORTANT NOTE',
          'Your device seems to be working offline. Once THIS DEVICE is online again, ' +
          'open FRAMEHOW on THIS DEVICE and the project will upload to the cloud. ' +
          'Until then, your changes are not available on other devices.',
        );
        return;
      }
      showToast(asMessage(e, 'Could not create project.'));
      return;
    }
  }

  // 4. Wait for any background sync (flushSyncNow) to finish first.
  //    On iOS, opening the menu fires flushSyncNow() which can still be
  //    in flight when the user taps Save. If we sync concurrently the
  //    server rejects the second request as a conflict.
  if (isPushInFlight() && !retryIsCreating()) {
    showToast('WAIT…');
    const MAX_WAIT = 15_000;
    const start = Date.now();
    while (isPushInFlight() && Date.now() - start < MAX_WAIT) {
      await new Promise(r => setTimeout(r, 100));
    }
  }

  // 5. Sync the current state to /sync.
  //    Set cloudSyncInFlight so the debounced push doesn't
  //    fire a concurrent sync while we're uploading images / POSTing.
  if (anotherIsOpenNow()) {
    const told = await givePendingItsProject(savedForKey, projectId, cp.name).catch(() => false);
    trace(`  save stopped: another project was opened before "${cp.name}" could be sent — its work is filed on this device${told ? ' and goes up into it' : ''}`);
    return;
  }
  setCloudSyncInFlight(true);
  const began = pushBegan();
  try {
    await syncCurrentToServer(projectId);
    if (anotherIsOpenNow()) { trace(`  save of "${cp.name}" finished after another project was opened — the open project is left as it is`); return; }
    markSaved(projectId);
    // Only what this save carried; anything changed meanwhile stays unsent
    // and goes with the next push (#496).
    if (pushSucceeded(began)) setTimeout(() => void flushSyncNow(), 300);
    updateLastKnownTimestamp(Date.now());

    // If this project was carrying work made offline, put a restore point in
    // the cloud stamped with when that work was actually made — so it is
    // recoverable from any device, not just this one. Then hand the device
    // copy over to its 24-hour safety window.
    for (const key of [localProjectId(), projectId]) {
      const rec = await getPending(key);
      if (!rec) continue;
      try {
        await api.post(
          `/projects/${encodeURIComponent(projectId)}/snapshots`,
          { reason: 'offline', madeAt: rec.savedAt },
          getToken(),
        );
      } catch { /* the copy stays on the device either way */ }
      await markPendingUploaded(key);
    }

    fhTrack('project_saved');
    showToast('SAVED.');
  } catch (e) {
    if (e instanceof AnotherProjectNow) {
      const told = await givePendingItsProject(savedForKey, projectId, cp.name).catch(() => false);
      trace(`  save of "${cp.name}" stopped half way: another project was opened — its work is filed on this device${told ? ' and goes up into it' : ''}`);
      return;
    }
    showToast(asMessage(e, 'Could not save project.'));
  } finally {
    setCloudSyncInFlight(false);
  }
}

/**
 * EVERYTHING STARTING A NEW PROJECT HAS TO CLEAR (#423).
 *
 * Split out of startNewProject so the browser tests can use it instead of
 * making their own arrangements. The test door called `startFromScratch`, which
 * empties the storyboard but leaves the app still pointing at the project that
 * was open — so `saveNow()` wrote the "new" project INTO the old one and handed
 * back the old id. Any test that made two projects was really working on one,
 * which is exactly why nothing ever caught a fault in switching between them.
 *
 * A door must be the app's own path, never a copy of it. This is that path.
 */
export async function beginNewProject(): Promise<void> {
  if (state().sortEditingId) closeSortMode();

  // File the outgoing project BEFORE the store is wiped. Online this uploads
  // it; offline it is written to the device under its own key. Opening another
  // project already did this — creating a new one did not, and relied on the
  // last failed push having happened to catch everything.
  await flushSyncNow();

  // THE USER'S OWN NAMES MAY HAVE CHANGED ON ANOTHER DEVICE (#510). Refresh the
  // profile quietly — at most a moment; offline, what was remembered stands.
  if (getToken()) {
    await Promise.race([loadCurrentUser().catch(() => null), new Promise((r) => setTimeout(r, 1500))]);
  }

  // THE PROJECT BEING LEFT IS FILED FIRST if the server has not confirmed all of
  // it (never saved, no line): it stays in the project list, and an unsaved one
  // becomes "Untitled …" on the server by itself (12 Nov).
  if (getCurrentProject().dirty && state().frames.length > 0) {
    try { await fileOpenProjectAsUnsent(); } catch { /* the copy filed at its last change stands */ }
  }

  resetStoryboardState();
  resetProjectSyncGuards();
  useStore.setState({ portraitMode: false, projectType: 'landscape' });
  clearCurrentProject();
  clearPushedFingerprints();
  // Clear stale timestamp from previous project so the first sync for the new
  // project doesn't carry an old base_updated_at that could trigger a 409.
  lastKnownUpdatedAt = null;
  takenFromServerAt = null;        // a different project — nothing taken yet (#299)
  lookForUnsentCopiesSoon(2_500);  // what was left behind goes up now (an unsaved project becomes "Untitled …", 12 Nov)
}

async function startNewProject(): Promise<void> {
  // 50 PROJECTS AN ACCOUNT (limits.ts, 23 Nov) — asked before anything is left.
  if (await (await import('./limits')).projectLimitReached()) return;
  // Spec: only one unsaved project at a time.
  const cp = getCurrentProject();
  if (cp.dirty) {
    const ok = await showConfirm(
      'Start a new project?\n\n' +
      'Your current work is kept on this device and stays in the project list ' +
      'until it has reached the cloud.',
    );
    if (!ok) return;
  }
  await beginNewProject();
  // Refresh DOM
  (window as any).__fh_renderAll?.();
  // Show Signpost modal so the user can pick what to do next
  window.dispatchEvent(new CustomEvent('fh:open-signpost'));
}

async function openLoginThenContinue(): Promise<void> {
  await openAccountModal('login');
}

// ---------------------------------------------------------------------------
// R2 image helpers
// ---------------------------------------------------------------------------

function isLocalImage(src: string): boolean {
  return src.startsWith('data:') || src.startsWith('blob:');
}

async function localImageToBlob(src: string): Promise<{ blob: Blob; contentType: string }> {
  if (src.startsWith('data:')) {
    const match = src.match(/^data:([^;]+);base64,(.+)$/s);
    if (!match) throw new Error('Invalid data URL');
    const contentType = match[1];
    const base64 = match[2];
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return { blob: new Blob([bytes], { type: contentType }), contentType };
  }
  if (src.startsWith('blob:')) {
    const res = await fetch(src);
    const blob = await res.blob();
    return { blob, contentType: blob.type || 'image/png' };
  }
  throw new Error('Not a local image');
}

/** "TOO MANY PICTURES AT ONCE" IS WAITED OUT, NOT FAILED (17 Nov). The server
 *  takes 60 pictures a minute per account and answers 429 beyond that. Until
 *  today a 429 failed the whole save, and the retry sent every picture again.
 *  Now every upload waits here while the door is shut, and tries again. */
let _uploadDoorShutUntil = 0;
const UPLOAD_DOOR_WAIT_MS = 15_000;
const UPLOAD_DOOR_TRIES = 6;          // 6 × 15 s: the server's minute is over well before

async function uploadImageToR2(
  src: string,
  token: string,
  /** The project the picture is sent for: rides on the file, so the project
   *  takes it along when it is deleted for good (17 Nov, the "125 pictures"). */
  forProject?: string | null,
): Promise<{ r2_key: string; size_bytes: number; content_type: string }> {
  const { blob, contentType } = await localImageToBlob(src);
  // (the simulator only: a slow line, without a proxy that loses the picture)
  const slowMs = Number((window as never as { __fh_slowUploadMs?: number }).__fh_slowUploadMs ?? 0);
  if (slowMs > 0 && (window as never as { __fh_test?: unknown }).__fh_test) await new Promise((r) => setTimeout(r, slowMs));
  const send = () => fetch(`${API_BASE_URL}/upload${forProject ? `?project=${encodeURIComponent(forProject)}` : ''}`, {
    method: 'POST',
    headers: {
      'Content-Type': contentType,
      'Authorization': `Bearer ${token}`,
    },
    body: blob,
  });
  let res!: Response;
  for (let attempt = 1; ; attempt++) {
    const shut = _uploadDoorShutUntil - Date.now();
    if (shut > 0) await new Promise((r) => setTimeout(r, shut));
    res = await send();
    if (res.status !== 429 || attempt >= UPLOAD_DOOR_TRIES) break;
    const waitMs = Number((window as never as { __fh_test?: unknown; __fh_uploadDoorWaitMs?: number }).__fh_test ? ((window as never as { __fh_uploadDoorWaitMs?: number }).__fh_uploadDoorWaitMs ?? UPLOAD_DOOR_WAIT_MS) : UPLOAD_DOOR_WAIT_MS);
    if (_uploadDoorShutUntil <= Date.now()) {
      _uploadDoorShutUntil = Date.now() + waitMs;
      trace(`  the server takes no more pictures this minute (429) — waiting ${Math.round(waitMs / 1000)} s, then the pictures go on by themselves`);
    }
  }
  if (!res.ok) {
    const text = await res.text();
    let body: any = {};
    try { body = JSON.parse(text); } catch { /* ignore */ }
    throw {
      status: res.status,
      code: body?.error?.code ?? 'upload_failed',
      message: body?.error?.message ?? 'Image upload failed.',
      storage: body?.storage,
    } as ApiError & { storage?: { used: number; limit: number; pending?: number } };
  }
  const out = await res.json() as { r2_key: string; size_bytes: number; content_type: string };
  // THE PICTS LIBRARY'S PREVIEW GOES WITH ITS PICTURE (27 Oct, Roman: "can't it
  // go together?"): straight after the picture, in the same step. It never
  // holds the picture back — at most a few seconds, and a preview that does not
  // make it is noted on the device and sent with the next sync.
  // NOT AWAITED (run 516): the push waited for the preview, grew longer, and a
  // picture added in that moment was lost to a pull before its own push. The
  // preview goes out right now, beside the push; a miss is noted and retried.
  void import('./picts')
    .then((m) => { void m.sendPreviewNow(out.r2_key, src); void m.sendUnsentPreviews(); })
    .catch(() => { /* noted on the device; the next sync sends it */ });
  return out;
}

// R2 image cache: avoids re-downloading the same image when pulling updates
// that didn't actually change the images. Keyed by r2_key → data URL.
const r2ImageCache = new Map<string, string>();

/** WHAT APP MEMORY HOLDS, SAID (16 Nov, Roman: "how can APP MEMORY be empty when
 *  there is a project on screen?" — it cannot; I had no number to show). The
 *  open project's pictures, each once, and what lies beside them: the side copy
 *  of pictures fetched from the SERVER in this session, and the previews
 *  standing in for pictures still on their way. */
export function sayAppMemory(when: string): void {
  void import('./fill25').then(({ picturesInAppMemory }) => {
    const p = picturesInAppMemory();
    const held = new Set<string>();
    const st = state();
    for (const f of st.frames) if (f.src) held.add(f.src);
    for (const strip of Object.keys(st.stripVersions)) for (const fid of Object.keys(st.stripVersions[strip] ?? {})) for (const v of st.stripVersions[strip][+fid] ?? []) if (v.bgImage) held.add(v.bgImage);
    let besideN = 0, besideChars = 0;
    for (const v of r2ImageCache.values()) if (!held.has(v)) { besideN++; besideChars += v.length; }
    trace(`APP MEMORY ${when}: the open project holds ${p.pictures} picture(s), ${p.mb} MB · beside it: ${besideN} fetched picture(s) no card shows, ${Math.round((besideChars / 1048576) * 10) / 10} MB · ${standInCount()} preview(s) standing in`);
  }).catch(() => { /* a line for the log, nothing more */ });
}

/** The server has no such file any more: deleted in the PICTS library on
 *  another device, before this one pulled the mark (28 Oct, Roman's iPad:
 *  "could not load all the content"). Not a failed load — a deleted picture. */
class PictureGone extends Error { constructor(public key: string) { super(`picture gone: ${key}`); } }

/** A picture being fetched is fetched once, whoever asks meanwhile (13 Nov:
 *  the pictures of an opened project come in the background, and a fetch of
 *  the same project in that time asks for the same ones). */
const _picturesInTheAir = new Map<string, Promise<string>>();
function fetchImageFromR2(r2Key: string, token: string): Promise<string> {
  const going = _picturesInTheAir.get(r2Key);
  if (going) return going;
  const p = fetchImageFromR2Once(r2Key, token).finally(() => { _picturesInTheAir.delete(r2Key); });
  _picturesInTheAir.set(r2Key, p);
  return p;
}
async function fetchImageFromR2Once(r2Key: string, token: string): Promise<string> {
  const cached = r2ImageCache.get(r2Key);
  if (cached) return cached;

  const res = await fetch(`${API_BASE_URL}/images/${r2Key}`, {
    headers: { 'Authorization': `Bearer ${token}` },
  });
  if (res.status === 404) throw new PictureGone(r2Key);   // deleted in the library (28 Oct)
  if (!res.ok) throw new Error(`Failed to fetch image: ${res.status}`);
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      r2ImageCache.set(r2Key, dataUrl);
      resolve(dataUrl);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// ---------------------------------------------------------------------------
// Sync mapping (local store ↔ backend tree)
// ---------------------------------------------------------------------------

interface CloudProjectTree {
  project: { id: string; name: string; created_at: number; updated_at: number; last_device_id: string | null; last_device_name: string | null; metadata: string | null };
  strips: Array<{ id: string; project_id: string; label: string | null; sort_order: number; updated_at: number }>;
  frames: Array<{ id: string; strip_id: string; label: string | null; sort_order: number; crop_w: number | null; crop_h: number | null; text_content: string | null; table_data: string | null; version_label: string | null; strip_labels: string | null; hidden: number; note: string | null; scribbles: string | null; updated_at: number;
    /** Owned by the frame. Older rows have none — the metadata list covers those. */
    needs?: string | null; notes?: string | null; setup_id?: string | null;
    /** When the change was MADE, not when it was sent. Absent on older rows. */
    content_changed_at?: number | null }>;
  versions: Array<{ id: string; frame_id: string; label: string | null; type: string; hidden: number; starred: number; note: string | null; updated_at: number; tags?: string | null; content_changed_at?: number | null; sort_order?: number | null }>;
  images: Array<{ id: string; version_id: string; r2_key: string; width: number | null; height: number | null; size_bytes: number | null; content_type: string | null; updated_at: number;
    /** Deleted in the PICTS library (28 Oct): the card keeps its drawings and text and says so. */
    deleted_at?: number | null }>;
  drawings: Array<{ id: string; version_id: string; drawing_data: string; updated_at: number }>;
  deletions?: Array<{ id: string; entity_type: string; entity_id: string; deleted_at: number; device_id: string | null }>;
  /** Project settings, one entry per item. Absent from an older server. */
  settings?: SettingItem[];
  /** The server's clock when it answered. Sent back as `since` next time — the
   *  device's own clock is never used for this (#280). */
  server_now?: number;
  /** false = only what changed since `since`. Absent or true = the whole thing. */
  full?: boolean;
}

function uuid(): string {
  return crypto.randomUUID();
}

/** Count non-null images across all frames and strip versions in the current state. */
function countCurrentImages(): number {
  const s = state();
  let count = 0;
  for (const f of s.frames) {
    if (f.src) count++;
  }
  for (const stripId of Object.keys(s.stripVersions)) {
    const map = s.stripVersions[stripId];
    if (!map) continue;
    for (const fid of Object.keys(map)) {
      const vers = map[+fid];
      if (!vers) continue;
      for (const v of vers) {
        if (v.bgImage) count++;
      }
    }
  }
  return count;
}

// ---------------------------------------------------------------------------
// Conflicts held by the server
//
// A disagreement about a frame is the project's business, not one device's.
// The server keeps the version it would not take, so the question can be asked
// and answered from any device — and the losing work is never stranded on a
// machine that happens to be closed.
// ---------------------------------------------------------------------------


/** Name a side the way the user would: by device and when it was made. */
/** Say what the frame actually holds after a decision — names, not just a
 *  count, so "it is not in the layout" can be told apart from "it is not in
 *  the data". */

function sideWho(frameLabel: string, device: string | null, isThisDevice: boolean,
                 fallback = 'another device'): string {
  const who = device || fallback;
  return `${frameLabel} · ${who}${isThisDevice ? ' (this one)' : ''}`;
}

function sideWhen(madeAt: number | null): string {
  return madeAt ? `changed ${formatClockTime(madeAt)}` : '';
}

/**
 * Ask about every frame the server is holding a decision on.
 *
 * Runs one question at a time. While a question is on screen the device checks
 * every few seconds whether someone answered it elsewhere — if so it closes
 * itself rather than leaving live buttons on a settled question.
 */
interface OpenSettingConflict {
  id: string;
  kind: string;
  item_id: string;
  losing_json: string;
  device_name: string | null;
  made_at: number | null;
  winner_device: string | null;
  winner_made_at: number | null;
}

/** Ask about every sort order the server is holding a decision on. */
let askingAboutSettings = false;

async function askAboutOpenSettingConflicts(projectId: string): Promise<void> {
  if (askingAboutSettings) return;
  askingAboutSettings = true;
  try {
    let list: OpenSettingConflict[];
    try {
      const res = await api.get<{ conflicts: OpenSettingConflict[] }>(
        `/projects/${encodeURIComponent(projectId)}/setting-conflicts`, getToken());
      list = res.conflicts ?? [];
    } catch {
      return;   // ask again next time; nothing is lost by not asking now
    }
    if (list.length === 0) return;
    trace(`  ${list.length} sort order decision(s) waiting`);

    const { showSortOrderConflict } = await import('./modals');

    for (const c of list) {
      const here = getDeviceName();
      let name = '?';
      try {
        const parsed = JSON.parse(c.losing_json) as { data?: { name?: string } };
        name = parsed.data?.name || '?';
      } catch { /* fall back to '?' */ }
      const mine = state().sortOrders.find((o) => o.id === c.item_id);
      if (mine?.name) name = mine.name;
      // WHICH ORDER, WHO AGAINST WHOM, AND WHAT THE LOSING COPY SAYS (#510) —
      // a false decision can only be traced if the log names it.
      trace(`  decision on "${name}" (${c.item_id.slice(0, 12)}): ${c.device_name ?? '?'}@${c.made_at ?? '?'}`
        + ` vs ${c.winner_device ?? '?'}@${c.winner_made_at ?? '?'} · losing: ${c.losing_json.slice(0, 160)}`);

      const choice = await showSortOrderConflict({
        orderName: name,
        keepLabel:  sideWho(name, c.winner_device, c.winner_device === here, 'the cloud')
                    + (c.winner_made_at ? ` · ${sideWhen(c.winner_made_at)}` : ''),
        otherLabel: sideWho(name, c.device_name, c.device_name === here, 'this device')
                    + (c.made_at ? ` · ${sideWhen(c.made_at)}` : ''),
        keepDevice: c.winner_device,
        otherDevice: c.device_name,
        stillOpen: async () => {
          try {
            const r = await api.get<{ conflicts: OpenSettingConflict[] }>(
              `/projects/${encodeURIComponent(projectId)}/setting-conflicts`, getToken());
            return (r.conflicts ?? []).some((x) => x.id === c.id);
          } catch { return true; }   // can't tell — leave it up
        },
      });

      const take = async () => {
        // Just pull. Do NOT wipe what we believe the server holds: that made
        // every setting look unsent, so ordinary pulls were held back and the
        // next push claimed base 0 on every order — which reads as "I changed
        // this blind" and had the server file a fresh conflict for each one.
        // Answering those produced the same state again, for ever.
        // The forced pull already bypasses the unsent guards, and applying the
        // server's settings sets every base correctly.
        lastKnownUpdatedAt = 0;
        await tryPullFromCloud(true);
      };

      if (!choice) {
        trace('  sort order decision was answered on another device — taking that result');
        await take();
        continue;
      }

      try {
        const res = await api.post<{ already_resolved?: boolean; resolution?: string } & CloudProjectTree>(
          `/projects/${encodeURIComponent(projectId)}/setting-conflicts/${encodeURIComponent(c.id)}`,
          { choice, device_id: getDeviceId(), device_name: getDeviceName() }, getToken());
        if (res.already_resolved) {
          trace(`  already decided elsewhere: ${res.resolution} — taking that result`);
          await take();
          continue;
        }
        trace(`  sort order decided: ${choice}`);
        stampChangedSettings(projectId);
        applySettingsToStore(res.settings);
        adoptSettingsFromServer(res.settings, projectId);
        (window as any).__fh_renderAll?.();
      } catch {
        trace('  could not send the sort order decision — will ask again');
      }
    }
  } finally {
    askingAboutSettings = false;
  }
}

/** One asker at a time. The question is raised from two places — the tail of a
 *  push and the heartbeat — and both can fire within a second of each other.
 *  Without this the same conflict got two pickers, and answering one left the
 *  device taking the same result twice. */



/**
 * IS THIS STRIP STILL EMPTY — as in, has anyone ever put anything in it (#358).
 *
 * True only for the single blank version the app makes for itself when a strip
 * is first shown, so the card has something to draw. Nobody made it. Anything at
 * all — a stroke, a picture, a note, a star, a setup tag, a hidden flag, or a
 * second version — makes it work, and work is both sent and kept.
 *
 * Deliberately narrow. A version that has ever reached the server keeps its
 * name, so nothing that already exists anywhere can be dropped by this.
 */
export { untouchedStrip };   // lives in changeStamps.ts now (#516), same rule

async function syncCurrentToServer(projectId: string): Promise<void> {
  // THIS PUSH IS FOR THE PROJECT ON THE SCREEN NOW (12 Nov). It waits for the
  // server twice — the pictures, then the project — and reads the settings and
  // writes ids back into the shots AFTER those waits. If another project is on
  // the screen by then, the settings read would be the other project's (they
  // went up under this one's name on Roman's phone) and the ids would be
  // written into the other project's shots. So it asks each time it comes
  // back, and stops.
  const forProject = openProjectToken();
  const stopIfAnotherProject = (where: string): void => {
    if (!isAnotherProjectNow(forProject)) return;
    trace(`  push of "${projectId.slice(0, 8)}" stopped ${where}: another project is on the screen — nothing of it is read or written here`);
    throw new AnotherProjectNow();
  };
  // Safety net: refuse to push zero frames — prevents wiping a project on the server
  if (state().frames.length === 0) {
    console.warn('[sync] Aborted: state has 0 frames — refusing to overwrite server data');
    return;
  }
  // Safety net: refuse to push if all images disappeared but the project previously had them.
  // This catches the race where a pull loaded structure but R2 images haven't arrived yet.
  const currentImageCount = countCurrentImages();
  if (currentImageCount === 0 && _lastKnownImageCount > 0) {
    console.warn(`[sync] Aborted: state has 0 images but last known count was ${_lastKnownImageCount} — refusing to overwrite server data`);
    throw new Error('Save cancelled: the project looks empty. Nothing was uploaded, your work is safe.');
  }
  // Safety net: frame count should never decrease unless tombstones account for it.
  // Catches corrupt state, partial data, or races that would wipe frames on the server.
  const currentFrameCount = state().frames.length;
  const tombstonedFrameCount = _pendingTombstones.filter((t) => t.entity_type === 'frame').length;
  if (_lastKnownFrameCount > 0 && currentFrameCount < _lastKnownFrameCount - tombstonedFrameCount) {
    console.warn(`[sync] Aborted: ${currentFrameCount} frames locally but expected at least ${_lastKnownFrameCount - tombstonedFrameCount} (last known: ${_lastKnownFrameCount}, tombstones: ${tombstonedFrameCount})`);
    throw new Error('Save cancelled: fewer frames than expected. Nothing was uploaded, your work is safe.');
  }
  // Flush in-progress text/table edits from DOM to frame objects before snapshotting
  saveOpenTextEdits();
  saveOpenTableEdits();
  const s = state();
  const cp = getCurrentProject();
  const now = Date.now();
  const token = getToken()!;

  // ---------------------------------------------------------------------------
  // DELTA PUSH: compute fingerprints for all frames and only include those
  // that changed since the last push. If no stored fingerprints exist (first
  // push, project switch, after pull), all frames are included.
  // ---------------------------------------------------------------------------
  const currentFingerprints = new Map<string, string>();
  const dirtyLocalIds = new Set<number>();

  s.frames.forEach((f, i) => {
    const fp = frameFingerprint(f, i, s);
    const serverId = f.serverFrameId || `new_${f.id}`;
    currentFingerprints.set(serverId, fp);
    // Frame is dirty if: no stored fingerprint (new/first push) OR fingerprint changed
    if (_lastPushedFingerprints.get(serverId) !== fp) {
      dirtyLocalIds.add(f.id);
    }
  });

  // Check for deleted frames (in fingerprint store but not in current state).
  // These are handled by tombstones — no need to include them as dirty frames.

  // Partial means "the server already has this project, send it changes".
  // It used to also require that SOME frame was unchanged — so a device that
  // had been offline long enough to touch every frame sent a FULL push, and
  // full mode DELETES the whole project on the server and writes only what
  // that device holds. One device coming back from a day away erased the
  // other's work entirely. How many frames changed says nothing about whether
  // the server's copy should be thrown away.
  // A full replace is for ONE case only: a project the server has never seen.
  // Not for "this device has forgotten what the server holds", which is what a
  // pull that keeps every local frame leaves behind (#268).
  const isPartial = shouldSendOnlyChanges({
    hasCloudId: Boolean(cp.projectId),
    confirmedFrames: _lastPushedFingerprints.size,
    framesTheServerHas: _serverFrameTimes.size,
  });
  const hasDirtyFrames = dirtyLocalIds.size > 0;

  // NOTE: we do NOT skip when hasDirtyFrames is false. Metadata changes
  // (groups, setups, strip renames) don't alter frame fingerprints, so we
  // must still push to update the project metadata on the server. A partial
  // push with 0 dirty frames is cheap — it just updates the project row.

  if (!isPartial) {
    trace('  FULL REPLACE — this device believes the server has never seen this project');
  }
  console.log(`[sync] Delta push: ${dirtyLocalIds.size}/${s.frames.length} frames dirty, partial=${isPartial}`);
  trace(`  delta: ${dirtyLocalIds.size}/${s.frames.length} frames changed · partial=${isPartial}`);

  // A partial push with nothing in it still moves the project's timestamp on
  // the server, which makes every other device think there is something new
  // and pull. Each side's empty push provokes the other. If there is nothing
  // to say, say nothing.
  // Project settings are not on any frame, so they need their own answer to
  // "is there anything to say". Without this they only ever travelled when a
  // frame happened to change at the same time.
  // Stamp first, so a change made a moment ago counts. Then ask the settings
  // themselves — they know what the server has confirmed, which the
  // whole-project fingerprint could not answer until after a first push.
  stampChangedSettings(cp.projectId);
  // Also stamp frames and versions here, before the payload is built: a change
  // made a second ago pushes immediately, so waiting for the next autosave
  // would send it with no change time at all.
  stampChangedContent(cp.projectId);
  // THE PROJECT'S NAME COUNTS AS A CHANGE (15 Oct, Roman). Naming an
  // "Untitled …" project that was already fully on the server changed nothing
  // else, so the save stopped at "nothing changed" and the server — and the
  // project list — kept "Untitled".
  const nameChanged = _lastPushedName !== null && cp.name !== _lastPushedName;
  if (nameChanged) trace(`  project name changed — sending: "${cp.name}"`);
  const metaChanged =
    settingsNeedPush() || nameChanged ||
    (_lastPushedMeta !== '' && projectMetaFingerprint(s) !== _lastPushedMeta);
  if (metaChanged && !nameChanged) {
    const names = unsentSettingNames();
    trace(`  project settings changed — sending${names.length ? ': ' + names.join(', ') : ' (the metadata blob)'}`);
  }

  if (isPartial && dirtyLocalIds.size === 0 && _pendingTombstones.length === 0 && !metaChanged) {
    trace('  nothing changed — not sending');
    return;
  }

  // Debug: trace scribble data in push
  for (const f of s.frames) {
    if (f.scribbles && f.scribbles.length > 0) {
      const isDirty = dirtyLocalIds.has(f.id);
      console.log(`[sync][scribble] frame ${f.id} has ${f.scribbles.length} scribbles, dirty=${isDirty}, serverFrameId=${f.serverFrameId || 'NONE'}`);
    }
  }

  // One strip per project — all frames live here. Strip versions use type prefixes.
  const stripId = uuid();
  const strips = [{ id: stripId, label: 'Main', sort_order: 0, updated_at: now }];


  const frames: Array<{ id: string; strip_id: string; label: string | null; sort_order: number; crop_w: number | null; crop_h: number | null; text_content: string | null; table_data: string | null; version_label: string | null; strip_labels: string | null; hidden: boolean; note: string | null; scribbles: string | null; updated_at: number; base_updated_at?: number;
    needs: string | null; notes: string | null; setup_id: string | null;
    content_changed_at?: number }> = [];
  const versions: Array<{ id: string; frame_id: string; label: string | null; type: string; hidden: boolean; starred: boolean; note: string | null; updated_at: number; tags?: string | null; content_changed_at?: number;
    /** Does this card still have a drawing on it? Sent for every card in this
     *  push, so "rubbed out" can be told apart from "I do not know" (#475). */
    has_drawing?: boolean; sort_order?: number }> = [];
  const drawings: Array<{ id: string; version_id: string; drawing_data: string; updated_at: number }> = [];
  const imageUploads: Array<{
    versionId: string; src: string;
    // Tracking fields so we can write r2Key back to the store after upload
    _localFrameId?: number; _isMain?: boolean;
    _stripType?: string; _versionIdx?: number;
  }> = [];
  const images: Array<{
    id: string; version_id: string; r2_key: string;
    width: number | null; height: number | null;
    size_bytes: number | null; content_type: string | null;
    updated_at: number;
  }> = [];

  // Map local frame id → server frame UUID (needed for group remapping)
  const localToServerFrame = new Map<number, string>();
  // Map version UUID → setupTagged value (stored in metadata to avoid D1 schema change)
  const versionTags: Record<string, string> = {};

  // Track which local frames/versions got which server UUIDs so we can
  // persist them back to the store after a successful push.
  const frameIdUpdates: Array<{ localId: number; serverFrameId: string; serverMainVersionId: string }> = [];
  // (13 Dec: by NAME, never by place — see "A VERSION KEEPS ITS NAME" below)
  const versionIdUpdates: Array<{ stripType: string; localFrameId: number; serverVersionId: string }> = [];

  // Build localToServerFrame for ALL frames (needed for group remapping in metadata).
  // Pre-assign server UUIDs for new frames so they're consistent.
  const preAssignedMainVersionIds = new Map<number, string>();
  s.frames.forEach((f) => {
    const frameId = f.serverFrameId || uuid();
    localToServerFrame.set(f.id, frameId);
    if (!f.serverFrameId) {
      const mainVersionId = uuid();
      preAssignedMainVersionIds.set(f.id, mainVersionId);
    }
  });

  // TWO VERSIONS WEARING ONE NAME ARE GIVEN A NAME EACH (13 Dec). What the fault
  // above left behind on a device: the server refuses such a project whole, so
  // nothing of it would ever go up again. The first one in the row keeps the
  // name; the others get names of their own and go up as what the person sees.
  // Nothing is dropped — a version too many on the server is not lost work.
  {
    const worn = new Set<string>();
    for (const f of s.frames) { if (f.serverMainVersionId) worn.add(f.serverMainVersionId); }
    let renamed = 0;
    for (const f of s.frames) {
      for (const stripType of ['ver', 'floor', 'refs']) {
        for (const lv of s.stripVersions[stripType]?.[f.id] ?? []) {
          if (!lv.serverVersionId) continue;
          if (worn.has(lv.serverVersionId)) {
            lv.serverVersionId = uuid(); renamed++;
            dirtyLocalIds.add(f.id);   // its shot goes up with this push
          }
          worn.add(lv.serverVersionId);
        }
      }
    }
    if (renamed) trace(`  ${renamed} version(s) wore the name of another version — each has a name of its own now (the server refuses a name twice)`);
  }

  // Now iterate only dirty frames for the payload
  s.frames.forEach((f, i) => {
    if (isPartial && !dirtyLocalIds.has(f.id)) return; // Skip clean frames

    const frameId = localToServerFrame.get(f.id)!;

    frames.push({
      id: frameId, strip_id: stripId, label: f.label || null, sort_order: i,
      crop_w: f.cropW || null, crop_h: f.cropH || null,
      text_content: f.textContent || null,
      table_data: f.tableData ? JSON.stringify(f.tableData) : null,
      version_label: f.stripLabels?.ver || null,
      strip_labels: f.stripLabels ? JSON.stringify(f.stripLabels) : null,
      hidden: !!f.hidden,
      note: f.note || null,
      scribbles: f.scribbles && f.scribbles.length > 0 ? JSON.stringify(f.scribbles) : null,
      updated_at: now,
      // What we believe this frame's server timestamp is. The server refuses
      // only frames that have moved since — not the whole push.
      base_updated_at: f.serverFrameId ? _serverFrameTimes.get(f.serverFrameId) : undefined,
      // Needs, notes and setup belong to the frame. They used to ride in the
      // project's metadata, which every push replaced whole — so the last
      // device to push owned every frame's needs, and a different push owned
      // every frame's notes. They still go in the metadata as well for now, so
      // nothing is lost while both are in use.
      needs: s.frameNeeds[f.id] ? JSON.stringify(s.frameNeeds[f.id]) : null,
      notes: s.frameNotes[f.id] ? JSON.stringify(s.frameNotes[f.id]) : null,
      setup_id: f.setupId ?? null,
      // WHEN it was changed, so the server can prefer the newer edit instead of
      // the later push. `updated_at` above is the push time.
      // Never "I don't know" (#379): a frame this device has not changed says
      // zero, which loses to any real edit instead of slipping past unjudged.
      content_changed_at: frameChangedAtForSending(f.serverFrameId, f.id),
    });
    if (f.scribbles && f.scribbles.length > 0) {
      console.log(`[sync][scribble] INCLUDED frame ${f.id} in push payload with ${f.scribbles.length} scribbles (${JSON.stringify(f.scribbles).length} bytes)`);
    }

    // Frame-level strokes → "main" version
    const mainVersionId = f.serverMainVersionId || preAssignedMainVersionIds.get(f.id) || uuid();
    frameIdUpdates.push({ localId: f.id, serverFrameId: frameId, serverMainVersionId: mainVersionId });

    // "RUBBED OUT" IS NOT THE SAME AS "I DO NOT KNOW" (#475).
    //
    // A drawing is only ever SENT when it has at least one stroke, and the
    // server deliberately deletes nothing it was not told about — the rule that
    // stopped one device wiping the other's SKETCH and REFS cards. Rub out
    // every stroke and the two rules meet: the device says nothing, the server
    // keeps the old drawing, and the next time the project is rebuilt from the
    // server's answer the strokes are drawn back on. #335 predicted exactly
    // this in its own comment and only fixed the half it could see.
    //
    // So a card the device IS describing now says whether it has a drawing.
    // Silence still means "I do not know" — this speaks only for cards in
    // this push, which are the ones this device has just been working on.
    versions.push({
      id: mainVersionId, frame_id: frameId, label: 'main', type: 'main',
      hidden: false, starred: false, note: null, updated_at: now,
      has_drawing: !!(f.strokes && f.strokes.length > 0),
      // WHEN IT CHANGED, like every other version (#499). Without it the server
      // judged the main picture by two clocks — its own write time against this
      // device's — so a device a few seconds behind was told "older than the
      // server" on every quick push, and each such push forced a fetch.
      content_changed_at: frameChangedAtForSending(f.serverFrameId, f.id),
    });
    if (f.strokes && f.strokes.length > 0) {
      drawings.push({ id: uuid(), version_id: mainVersionId, drawing_data: JSON.stringify(f.strokes), updated_at: now });
    }
    if (f.src && isLocalImage(f.src) && !f.r2Key && !f.awaitingPhoto) {
      // New image — needs uploading to R2 (not the camera's live frame: the real photo follows, 6 Nov)
      imageUploads.push({ versionId: mainVersionId, src: f.src, _localFrameId: f.id, _isMain: true });
    } else if (f.r2Key) {
      // Already in R2 — reuse the existing key (no upload needed)
      images.push({
        id: uuid(), version_id: mainVersionId, r2_key: f.r2Key,
        width: null, height: null, size_bytes: null, content_type: null,
        updated_at: now,
      });
    }

    // Helper: push versions for a strip type with optional type prefix
    const pushStripVersions = (stripVersions: Version[] | undefined, prefix: string, stripType: string) => {
      if (!stripVersions) return;
      // A STRIP NOBODY HAS TOUCHED HAS NOTHING TO SEND (#358).
      //
      // Showing a strip makes an empty placeholder version on every frame, so
      // the card has something to draw. It is not work — nobody made it — but it
      // was sent to the server like any other version, with a fresh name of its
      // own. So the desktop looked at the REFS strip and put 29 empty versions
      // up there; the iPad looked at the same strip and put up 29 more. Both
      // devices then showed two tabs on every card, both reading "r1", and
      // neither had made a single one of them.
      //
      // Nothing is sent for a strip in that state. The moment anything is
      // actually put in it — a drawing, a photograph, a note, a setup tag, a
      // star, a second version from the + button — it is work, and it goes.
      if (untouchedStrip(stripVersions)) return;
      stripVersions.forEach((lv, vi) => {
        // A VERSION KEEPS ITS NAME — IT IS WRITTEN ON THE VERSION ITSELF, THE
        // MOMENT IT IS FIRST SENT (13 Dec, Roman's iPhone: four photos taken,
        // one tagged to a setup while they were going up — then every save
        // refused by the server with 400, and "working offline" on the screen).
        //
        // A version that had no name yet was given one HERE, for the payload
        // only, and the name was written back after the push BY ITS PLACE IN THE
        // ROW ("the third version gets this name"). A tag or a star moves a
        // version to the front, and a tag puts copies in front on the other
        // shots of its setup — while the push is in the air. The names then
        // landed one place off: versions wore each other's names, and where a
        // row had grown, two versions wore the SAME name — the server refuses
        // that ("duplicate version_id"), every time, for good.
        //
        // The name is now put on the version before it is sent. Whatever moves
        // meanwhile, the version and its name move together. (An origin has
        // had its name from birth since #516; this is the same for the rest.)
        if (!lv.serverVersionId) lv.serverVersionId = uuid();
        const vid = lv.serverVersionId;
        versionIdUpdates.push({ stripType, localFrameId: f.id, serverVersionId: vid });
        const fullType = prefix ? `${prefix}:${lv.type}` : lv.type;
        versions.push({
          id: vid, frame_id: frameId, label: lv.label || null, type: fullType,
          hidden: !!lv.hidden, starred: versionStars(lv) as unknown as boolean, note: lv.note || null, updated_at: now,
          // The tag belongs to the version, same reasoning as needs and notes.
          tags: tagText(lv),
          content_changed_at: versionChangedAtForSending(lv.serverVersionId),
          // Same as the main card above (#475).
          has_drawing: !!(lv.strokes && lv.strokes.length > 0),
          // ITS PLACE (#531). The order of a shot's versions never travelled:
          // a reorder swapped and relabelled them, the labels went up, and the
          // pull lined them up by creation again — "they jumped back".
          sort_order: vi,
        });
        if (lv.strokes && lv.strokes.length > 0) {
          drawings.push({ id: uuid(), version_id: vid, drawing_data: JSON.stringify(lv.strokes), updated_at: now });
        }
        if (lv.bgImage && isLocalImage(lv.bgImage) && !lv.r2Key && !lv.awaitingPhoto) {
          // New version image — needs uploading (not the camera's live frame, 6 Nov)
          imageUploads.push({ versionId: vid, src: lv.bgImage, _localFrameId: f.id, _stripType: stripType, _versionIdx: vi });
        } else if (lv.r2Key) {
          // Already in R2 — reuse the existing key
          images.push({
            id: uuid(), version_id: vid, r2_key: lv.r2Key,
            width: null, height: null, size_bytes: null, content_type: null,
            updated_at: now,
          });
        }
        // Track strip-tag state for metadata (avoids D1 schema change)
        if (lv.setupTagged) {
          versionTags[vid] = tagText(lv)!;
        }
      });
    };

    // Ver strip versions (no prefix for backward compat with existing synced data)
    pushStripVersions(s.stripVersions.ver?.[f.id], '', 'ver');
    // Floor and refs strip versions (prefixed types)
    pushStripVersions(s.stripVersions.floor?.[f.id], 'floor', 'floor');
    pushStripVersions(s.stripVersions.refs?.[f.id], 'refs', 'refs');
  });

  // Collect versionTags from ALL frames (not just dirty ones) for metadata.
  // Metadata is project-wide and overwrites on every push, so we must include
  // tags from clean frames too — otherwise partial pushes wipe them.
  for (const f of s.frames) {
    // Skip frames already processed in the dirty loop above
    if (!isPartial || dirtyLocalIds.has(f.id)) continue;
    for (const stripType of ['ver', 'floor', 'refs']) {
      const vers = s.stripVersions[stripType]?.[f.id];
      if (!vers) continue;
      for (const lv of vers) {
        if (lv.setupTagged && lv.serverVersionId) {
          versionTags[lv.serverVersionId] = tagText(lv)!;
        }
      }
    }
  }

  // Build metadata JSON: stripDefs, groups (with remapped frame IDs), portraitMode, pdfAdjustRects
  const metaGroups = s.groups.map((g) => ({
    id: g.id,
    name: g.name,
    frameIds: g.frameIds.map((fid) => localToServerFrame.get(fid) || '').filter(Boolean),
    hiddenFrameIds: g.hiddenFrameIds.map((fid) => localToServerFrame.get(fid) || '').filter(Boolean),
  }));

  // Migrate PDF-adjust localStorage entries from 'local' → real project ID.
  // When a user first imports a PDF into a new (unsaved) project, rects and
  // the filename hint are stored under the key prefix "…_local_…". Once the
  // project is saved to cloud and gets a server UUID, we need to re-key those
  // entries so the sync can find them.
  const localRectsPrefix = 'pdfAdjustRects_local_';
  const keysToMigrate: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(localRectsPrefix)) keysToMigrate.push(k);
  }
  for (const oldKey of keysToMigrate) {
    const fileName = oldKey.slice(localRectsPrefix.length);
    const newKey = `pdfAdjustRects_${projectId}_${fileName}`;
    if (!localStorage.getItem(newKey)) {
      try { localStorage.setItem(newKey, localStorage.getItem(oldKey)!); } catch { /* quota */ }
    }
    localStorage.removeItem(oldKey);
  }
  const localLastPdf = localStorage.getItem('pdfAdjustLastFile_local');
  if (localLastPdf) {
    const newLastKey = `pdfAdjustLastFile_${projectId}`;
    if (!localStorage.getItem(newLastKey)) {
      try { localStorage.setItem(newLastKey, localLastPdf); } catch { /* quota */ }
    }
    localStorage.removeItem('pdfAdjustLastFile_local');
  }

  // Collect all PDF adjust rect entries for this project from localStorage
  const pdfAdjustRects: Record<string, any> = {};
  const rectsPrefix = `pdfAdjustRects_${projectId}_`;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(rectsPrefix)) {
      const fileName = k.slice(rectsPrefix.length);
      try { pdfAdjustRects[fileName] = JSON.parse(localStorage.getItem(k)!); } catch { /* skip */ }
    }
  }

  // Last imported PDF filename for Adjust tool hint
  const lastPdfName = localStorage.getItem(`pdfAdjustLastFile_${projectId}`) || undefined;

  // Build frame→setup mapping for sync (stored in metadata to avoid D1 schema change).
  // Uses SERVER frame UUIDs as keys so the mapping works across devices.
  const frameSetups: Record<string, string> = {};
  for (const f of s.frames) {
    const serverFid = localToServerFrame.get(f.id);
    if (f.setupId && serverFid) frameSetups[serverFid] = f.setupId;
  }

  // Build per-frame needs state for sync (keyed by server frame UUID)
  const syncFrameNeeds: Record<string, FrameNeedState> = {};
  for (const f of s.frames) {
    const serverFid = localToServerFrame.get(f.id);
    const fn = s.frameNeeds[f.id];
    if (serverFid && fn) syncFrameNeeds[serverFid] = fn;
  }

  // Build per-frame notes state for sync (keyed by server frame UUID)
  const syncFrameNotes: Record<string, FrameNoteState> = {};
  for (const f of s.frames) {
    const serverFid = localToServerFrame.get(f.id);
    const fnote = s.frameNotes[f.id];
    if (serverFid && fnote) syncFrameNotes[serverFid] = fnote;
  }

  // Remap sort order frameOrder arrays from local IDs → server IDs
  const metaSortOrders = s.sortOrders.map((o) => {
    const mapped: any = {
      id: o.id,
      name: o.name,
      description: o.description,
      frameOrder: o.frameOrder.map((fid) => localToServerFrame.get(fid) || '').filter(Boolean),
      breaks: o.breaks,
    };
    // THE GROUP TRAVELS TOO (#382). This object is built field by field, so
    // anything not named here is dropped on every push — the order would arrive
    // on the other device having forgotten which group it belongs to. A group
    // id is a plain number and groups are sent with the same ids they have
    // here, so it needs no remapping, unlike the frame ids above.
    if (o.groupId != null) mapped.groupId = o.groupId;
    if (o.bracketTree) mapped.bracketTree = remapBracketIds(o.bracketTree, localToServerFrame);
    if (o.sortedSnapshot) mapped.sortedSnapshot = o.sortedSnapshot.map((fid) => localToServerFrame.get(fid) || '').filter(Boolean);
    return mapped;
  });

  const metadata = JSON.stringify({
    stripDefs: s.stripDefs,
    columnNames: s.columnNames,
    groups: metaGroups,
    nextGroupId: s.nextGroupId,
    portraitMode: _serverKind ? _serverKind !== 'landscape' : s.portraitMode,
    projectType: keptKind(s.projectType),
    pdfAdjustRects: Object.keys(pdfAdjustRects).length > 0 ? pdfAdjustRects : undefined,
    pdfAdjustLastFile: lastPdfName,
    setups: s.setups.length > 0 ? s.setups : undefined,
    nextSetupId: s.nextSetupId > 1 ? s.nextSetupId : undefined,
    frameSetups: Object.keys(frameSetups).length > 0 ? frameSetups : undefined,
    versionTags: Object.keys(versionTags).length > 0 ? versionTags : undefined,
    stripTagInfoDismissed: s.stripTagInfoDismissed || undefined,
    needDefinitions: s.needDefinitions,
    frameNeeds: Object.keys(syncFrameNeeds).length > 0 ? syncFrameNeeds : undefined,
    frameNotes: Object.keys(syncFrameNotes).length > 0 ? syncFrameNotes : undefined,
    sortOrders: metaSortOrders.length > 0 ? metaSortOrders : undefined,
    nextSortOrderId: s.nextSortOrderId > 1 ? s.nextSortOrderId : undefined,
    activeSortOrderId: s.activeSortOrderId ?? undefined,
    storyFlowBreaks: s.storyFlowBreaks?.length > 0 ? s.storyFlowBreaks : undefined,
    camAspectRatio: s.camAspectRatio !== 'canvas' ? s.camAspectRatio : undefined,
    exportMeta: s.exportMeta && Object.values(s.exportMeta).some((v) => v) ? s.exportMeta : undefined,
  });

  // Upload NEW images to R2 in parallel (images with existing r2Key were already added above)

  // Map versionId → r2_key for writing back to the store after push
  const uploadedR2Keys = new Map<string, { r2Key: string; task: typeof imageUploads[0] }>();
  const usedAhead: string[] = [];          // pictures taken from, or added to, the sent-ahead notes in this push

  if (imageUploads.length > 0) {
    // A REFUSED PICTURE IS SAID, NOT SWALLOWED (12 Oct, Roman). Until today a
    // picture the server refused was skipped in silence: it stayed on this
    // device only, never reached the cloud or the other devices, and nobody
    // was told. Two refusals matter —
    //   too large (over 10 MB)  → the person is told once per push, in a box;
    //   storage full            → THE WHOLE SAVE STOPS, exactly as when the
    //                             server refuses the save itself (run 361: the
    //                             save went up without its picture and the shot
    //                             no longer waited with it). The refusal is
    //                             thrown on, and the one storage-full path in
    //                             the sync files the work and holds pushes.
    // ANY OTHER FAILURE FAILS THE SAVE (audit 9 Nov, CRITICAL). Until today a
    // timeout, a dropped connection or a 5xx on the upload was logged and
    // SKIPPED: the shot went up without its picture, was recorded as "on the
    // server", never retried, and the device copy was swept after 72 h — the
    // one silent way to lose a photograph. Now the error is thrown on like
    // storage-full: the push fails, the work is filed as unsent, and the retry
    // clock (20 s … 5 min, and at once when the connection returns) carries
    // the picture up with the next push. Only a 4xx refusal of THIS picture
    // (bad file, 400/415/422) is still skipped — retrying cannot help there —
    // and is said in a box instead of swallowed.
    let saidTooLarge = false;
    let saidRefused = false;
    let alreadyUp = 0;
    let failed: unknown = null;
    let full: (ApiError & { storage?: { used: number; limit: number; pending?: number } }) | null = null;
    // FOUR AT A TIME, AND WHAT WENT UP IS REMEMBERED (17 Nov, Roman's phone:
    // 100 test pictures, "picture upload failed (429)", 516 of 500 MB, and 125
    // pictures in the library that no project owned). Every picture of a save
    // used to go up AT THE SAME MOMENT, and when one of them failed the save
    // failed — and the retry sent ALL of them again, the ones that had arrived
    // too. Those first copies were on the server, counted in the storage, on no
    // card. Now: four at a time; and each picture that arrives is noted on the
    // device under its own content name (the sent-ahead note, 13 Nov — until
    // today only for a project standing in), so the next try takes the file the
    // server already has and sends only what is still missing.
    // THE SAME PICTURE ON TWO CARDS GOES UP ONCE (19 Nov: the first shot of a series
    // from an empty main card is a version AND a copy on the main card). Both would
    // start at the same moment, neither finding the other's note: two files of one
    // picture. The second waits for the first and takes its file.
    const goingUp = new Map<string, Promise<{ r2_key: string; size_bytes: number; content_type: string }>>();
    const uploadOne = async (task: typeof imageUploads[0]) => {
        if (full) return null;
        try {
          // SENT AHEAD ALREADY? (13 Nov) The pictures of a project that was left
          // go up one by one in the background before its shots do; this push
          // — the copy standing in for a second — takes the server's file from
          // the note instead of sending the picture again. And a picture it
          // does have to send is noted, so a push that is stopped half way
          // (a touch, the three seconds) has not sent it in vain.
          const aheadName = task.src.startsWith('data:') ? await nameOfPicture(task.src).catch(() => null) : null;
          if (aheadName) {
            const ahead = await sentAheadFor(aheadName, cp.projectId);
            if (ahead) { usedAhead.push(aheadName); alreadyUp++; return { task, versionId: task.versionId, r2_key: ahead.r2_key, size_bytes: ahead.size_bytes, content_type: ahead.content_type }; }
          }
          const twin = aheadName ? goingUp.get(aheadName) : undefined;
          if (twin) { const r2 = await twin; alreadyUp++; return { task, versionId: task.versionId, ...r2 }; }
          const sending = uploadImageToR2(task.src, token, cp.projectId);
          if (aheadName) { goingUp.set(aheadName, sending as never); sending.catch(() => undefined); }
          const r = await sending;
          if (aheadName) { await noteSentAhead(aheadName, { ...r, project: cp.projectId ?? undefined }).catch(() => undefined); usedAhead.push(aheadName); }
          return { task, versionId: task.versionId, ...r };
        } catch (e) {
          const err = e as ApiError & { storage?: { used: number; limit: number; pending?: number } };
          if (err?.status === 413 && err.code === 'image_too_large') {
            trace(`  picture refused: over 10 MB (version ${task.versionId.slice(0, 6)}) — it stays on this device`);
            if (!saidTooLarge) {
              saidTooLarge = true;
              void (async () => {
                const { showImportantNote } = await import('./modals');
                await showImportantNote('PICTURE TOO LARGE',
                  'This picture exceeds the maximum limit of 10 MB per photo, please use smaller pictures.');
              })();
            }
            return null;
          }
          if (err?.status === 413 && err.code === 'storage_full') {
            full = err;
            trace(`  picture refused: storage full (version ${task.versionId.slice(0, 6)}) — the save stops here`);
            return null;
          }
          const st = err?.status ?? 0;
          if (st >= 400 && st < 500 && st !== 401 && st !== 403 && st !== 408 && st !== 429) {
            trace(`  picture refused by the server (${st} ${err.code}) (version ${task.versionId.slice(0, 6)}) — it stays on this device`);
            if (!saidRefused) {
              saidRefused = true;
              void (async () => {
                const { showImportantNote } = await import('./modals');
                await showImportantNote('PICTURE NOT ACCEPTED',
                  'The server did not accept one of your pictures, it stays on this device only. Please load it again.');
              })();
            }
            return null;
          }
          trace(`  picture upload failed (status ${st || 'no response'}) (version ${task.versionId.slice(0, 6)}) — the save fails and will be retried; the pictures that did arrive are remembered and not sent again`);
          failed = e;
          return null;
        }
    };
    const results: Array<Awaited<ReturnType<typeof uploadOne>>> = new Array(imageUploads.length).fill(null);
    let nextUpload = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const i = nextUpload++;
        if (i >= imageUploads.length) return;
        results[i] = await uploadOne(imageUploads[i]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, imageUploads.length) }, worker));
    if (alreadyUp > 0) trace(`  ${alreadyUp} picture(s) were on the server already from an earlier try — taken from there, not sent again`);
    if (full) throw full;
    if (failed) throw failed;
    for (const r of results) {
      if (!r) continue;
      images.push({
        id: uuid(),
        version_id: r.versionId,
        r2_key: r.r2_key,
        width: null,
        height: null,
        size_bytes: r.size_bytes,
        content_type: r.content_type,
        updated_at: now,
      });
      uploadedR2Keys.set(r.versionId, { r2Key: r.r2_key, task: r.task });
    }
  }
  stopIfAnotherProject('after the pictures went up');
  trace(`  sending frames: ${frames.map((f) => f.id.slice(0, 6)).join(',') || '(none)'}`);

  // Say exactly what is going up, so "the sort order did not sync" can be told
  // apart from "the app never had one to send".
  stampChangedSettings(cp.projectId);
  const settingsOut = settingsForPush();
  // Say which frames carry a change time, so "newer wins did nothing" can be
  // told apart from "nobody knew when they changed".
  const stampBits = frames.map((f) =>
    `${f.id.slice(0, 6)}${f.content_changed_at ? '@' + f.content_changed_at : '@none'}`);
  if (frames.length > 0) trace(`  change times: ${stampBits.join(' ')}`);

  const orderBits = settingsOut
    .filter((i) => i.kind === 'sortOrder')
    .map((i) => `${i.item_id.slice(0, 8)} at ${i.changed_at} base ${i.base_changed_at ?? 0}`);
  trace(`  settings: ${settingsOut.length} item(s) · shooting orders [${orderBits.join(' | ') || 'none'}]`);

  // THE ARRANGEMENT, said out loud (#296).
  //
  // The line above lists SHOOTING orders only, so the story flow — the one item
  // that now carries the whole arrangement — did not appear in the log at all.
  // A re-order that travelled and a re-order that never left looked identical.
  const arrangement = settingsOut.find((i) => i.kind === 'frameOrder');
  if (arrangement) {
    let howMany = '?';
    try {
      const parsed = JSON.parse(arrangement.value ?? '{}') as { data?: string[] };
      howMany = String(parsed.data?.length ?? '?');
    } catch { /* leave it unknown */ }
    trace(`  story flow: ${howMany} frames · changed ${arrangement.changed_at}` +
          ` · server has ${arrangement.base_changed_at ?? 0}` +
          `${(arrangement.base_changed_at ?? 0) === arrangement.changed_at ? ' (already up there)' : ' — SENDING'}`);
  } else {
    trace('  story flow: not being sent');
  }
  // WHAT THIS PUSH CARRIES IS WHAT ITS SUCCESS MAY CLEAR (#515, run 249). A
  // deletion recorded while a push was in the air was cleared along with the
  // sent ones when that push came back OK — and the "sending again" push had
  // nothing left to carry. The shot stayed on the server and came back on
  // the next pull. Same fault as #496, for deletions.
  const sentTombstones = [..._pendingTombstones];
  if (sentTombstones.length) trace(`  deletions sent: ${sentTombstones.map((t) => `${t.entity_type} ${t.entity_id.slice(0, 6)}`).join(', ')}`);
  const res = await api.post<CloudProjectTree & {
    conflict?: boolean;
    /** Frames the server would not take because they changed elsewhere.
     *  Everything else in this push WAS applied. */
    rejected_frames?: Array<{ id: string; server_updated_at: number; server_offline: boolean }>;
    /** Sent, but not written: the server's copy was changed more recently. */
    stale_frames?: string[];
    stale_versions?: string[];
    /** Shots (and versions) that live in ANOTHER project — not touched (#523). */
    foreign_frames?: string[];
    foreign_versions?: string[];
    /** The account's storage after this push (#533). */
    storage?: { used: number; limit: number };
  }>(
    `/projects/${encodeURIComponent(projectId)}/sync`,
    {
      partial: isPartial,
      project: {
        name: cp.name,
        updated_at: now,
        base_updated_at: lastKnownUpdatedAt ?? cp.lastSavedAt ?? 0,
        device_id: getDeviceId(),
        device_name: getDeviceName(),
        metadata,
      },
      strips,
      frames,
      versions,
      images,
      drawings,
      deletions: sentTombstones.map((t) => ({
        id: t.id,
        entity_type: t.entity_type,
        entity_id: t.entity_id,
        deleted_at: t.deleted_at,
        device_id: t.device_id,
      })),
      // Each settings item with the time IT changed. The server keeps the newer
      // per item, so it stops mattering who pushed last.
      //
      // Stamped again HERE because a push can beat the autosave: renaming a
      // NEEDS category sends straight away, so the item went up unstamped, the
      // server refused it as not newer, and the reply put the old name back —
      // the edit snapping back in front of the user. This is not "stamping at
      // push time": anything made offline was already stamped by an autosave
      // long before, so only a change the autosave has not seen yet is caught.
      settings: settingsOut,
    },
    getToken(),
  );
  stopIfAnotherProject('when the server answered');
  if (usedAhead.length) void forgetSentAhead(usedAhead);   // the server names them now: the notes have done their work
  // Update lastKnownUpdatedAt so that the pull-on-focus mechanism doesn't
  // see our own push as a "newer remote version" and try to apply it.
  lastKnownUpdatedAt = now;
  noteStorage(res.storage);   // the figure, the 80/90/95 % notices (#533)

  // SHOTS OF ANOTHER PROJECT (#523). The server left them alone — they live,
  // safe and unchanged, in the project they were born in. Here they are in the
  // wrong one, and would be "rescued" and sent again every ten seconds for
  // ever. So they leave this project, with no deletion recorded: nothing is
  // deleted anywhere, they were simply never this project's.
  if ((res.foreign_frames?.length ?? 0) > 0 || (res.foreign_versions?.length ?? 0) > 0) {
    dropShotsOfAnotherProject(res.foreign_frames ?? [], res.foreign_versions ?? []);
  }

  // Some of what we just sent was older than the server's copy, so it was not
  // written. Take the server's version — otherwise this device keeps its own
  // and, worse, records itself as matching the server, so it never asks again.
  const staleCount = (res.stale_frames?.length ?? 0) + (res.stale_versions?.length ?? 0);
  if (staleCount > 0) {
    trace(`  ${staleCount} sent item(s) were older than the server — taking its copy`
      + ` (frames: ${(res.stale_frames ?? []).map((i) => i.slice(0, 6)).join(',') || 'none'}`
      + ` · versions: ${(res.stale_versions ?? []).map((i) => i.slice(0, 6)).join(',') || 'none'})`);
    // AND MEAN IT (#307). A frame that lost must stop counting as unsent work,
    // or the pull that follows protects it and the server's newer copy never
    // lands: both devices keep their own drawing and neither ever finds out.
    for (const id of res.stale_frames ?? []) {
      dropDirtyFrame(id);
      forgetPushedFingerprint(id);   // ours does NOT match the server
    }
    // ...and go and get it, past the "is there anything newer" test — the
    // server's copy is newer than ours whatever its clock says about the push
    // we just made.
    lastKnownUpdatedAt = 0;
    takenFromServerAt = 0;
  }

  // Learn the server's new timestamps, so the next push is judged correctly.
  for (const sf of res.frames ?? []) _serverFrameTimes.set(sf.id, sf.updated_at);
  // The reply is the whole project as the server now holds it. Standing on it
  // means the next pull can ask only for what changed after this moment (#280).
  // Good ground, but NOT proof of having heard — the frames in this reply are
  // not applied to the store, so the mark must not move (#320).
  if (cp.projectId && res.frames) {
    const heldBefore = _heldTree as unknown as MergeableTree | null;   // the reply before this one (19 Nov, carrySent)
    holdTree(cp.projectId, res as CloudProjectTree, false);
    // ...and WHAT THIS PUSH CARRIED, by id (A1, 9 Nov): the only rows the pull
    // that follows may call "my own push coming back" — see deltaAlreadyHeld.
    // A PUSH THE SERVER REFUSED ANY PART OF IS NOT "MINE COMING BACK" (run 613,
    // tests 28 and 29 red). When the server keeps the OTHER device's newer copy
    // of a shot or a version, its reply — and the pull after it — carry THEIR
    // row under an id this device sent. Sent and equal to the reply, yes; on
    // this screen, no. Skipping that pull left the two devices disagreeing for
    // good. So: anything refused, stale or foreign → no memory of the push,
    // and the pull is applied the ordinary way.
    // ...AND A PUSH THE SERVER QUIETLY KEPT ITS OWN ROW FOR (run 617, BIG DAY
    // part 3): a version write the server judged older is simply not done —
    // not always listed as stale. The reply then holds the server's row, not
    // mine, and the pull after it would be skipped as "mine coming back" while
    // this screen shows something else. So every sent row must come back as
    // sent, on the fields that are shown; one that does not → apply in full.
    const replyVersions = new Map((res.versions ?? []).map((v) => [v.id, v]));
    const replyFrames = new Map((res.frames ?? []).map((f) => [f.id, f]));
    const replyImages = new Map((res.images ?? []).map((i) => [i.version_id, i]));
    const n = (x: unknown) => (x === undefined || x === '' ? null : x);
    const notAsSent: string[] = [];
    for (const v of versions) {
      const r = replyVersions.get(v.id);
      if (!r || n(r.label) !== n(v.label) || n(r.type) !== n(v.type) || !!r.hidden !== !!v.hidden
        || (Number(r.starred) || 0) !== (Number(v.starred) || 0) || n(r.note) !== n(v.note) || n(r.tags) !== n(v.tags)
        || (typeof v.sort_order === 'number' && r.sort_order !== v.sort_order)) notAsSent.push(`version ${v.id.slice(0, 6)}`);
    }
    for (const f of frames) {
      const r = replyFrames.get(f.id);
      if (!r || n(r.label) !== n(f.label) || r.sort_order !== f.sort_order || !!r.hidden !== !!f.hidden
        || n(r.text_content) !== n(f.text_content) || n(r.note) !== n(f.note)) notAsSent.push(`frame ${f.id.slice(0, 6)}`);
    }
    for (const i of images) {
      const r = replyImages.get(i.version_id);
      // ...or the server holds it DELETED (deleted in the library on another
      // device while this one was away — run 773, test 48): sent live, held dead.
      if (!r || r.r2_key !== i.r2_key || r.deleted_at) notAsSent.push(`picture of ${i.version_id.slice(0, 6)}${r?.deleted_at ? ' (deleted elsewhere)' : ''}`);
    }
    if (notAsSent.length > 0) trace(`  the server holds something else than sent for ${notAsSent.length} row(s) (${notAsSent.slice(0, 4).join(', ')}) — the next fetch is applied in full`);
    const refusedAnything = notAsSent.length > 0 || (res.rejected_frames?.length ?? 0) + (res.stale_frames?.length ?? 0)
      + (res.stale_versions?.length ?? 0) + (res.foreign_frames?.length ?? 0) + (res.foreign_versions?.length ?? 0) > 0;
    const sentNow: SentRows = {
      frames: new Set(frames.map((f) => f.id)),
      versions: new Set(versions.map((v) => v.id)),
      images: new Set(images.map((i) => i.version_id)),
      drawings: new Set(drawings.map((d) => d.version_id)),
      // A setting is mine only if the server's copy carries MY change time —
      // the same item sent by both devices comes back as the newer one's.
      settings: new Map(settingsOut.map((x) => [`${x.kind}/${x.item_id}`, x.deleted_at ?? x.changed_at])),
      deletions: new Set(sentTombstones.map((t) => `${t.entity_type}/${t.entity_id}`)),
    };
    // TWO PUSHES BEFORE ONE FETCH (19 Nov): what the push before sent stays
    // "mine" where this reply still holds it exactly as the reply before did.
    const carriedBefore = _lastSent ? _lastSent.frames.size : 0;
    _lastSent = refusedAnything ? null : carrySent(_lastSent, heldBefore, res as unknown as MergeableTree, sentNow);
    if (_lastSent && carriedBefore > 0) {
      const kept = [..._lastSent.frames].filter((id) => !sentNow.frames.has(id)).length;
      if (kept > 0) trace(`  ${kept} shot(s) of the push before are still mine as sent — a fetch bringing them back is not news`);
    }
    if (refusedAnything) trace('  the server kept its own copy of something — the next fetch is applied in full');
  }
  // The reply carries the MERGED settings — ours where ours were newer, the
  // server's where they were not. Take both the values and their stamps, or
  // this device would keep pushing its older copy for ever.
  if (res.settings) {
    stampChangedSettings(cp.projectId);   // a change made while this push was in the air is later than its reply (#510)
    // TAKING THE ANSWER IS NOT WORK (25 Oct): applying the merged settings
    // rewrote the frames' arrangement, the strip and column names and the
    // needs in the store, and the listener took that for the user's doing —
    // "something changed while the push was in the air", and every photo went
    // up again. Settings keep their own unsent stamps, so nothing of the
    // user's is lost by not counting this.
    const wasSys = isSystemAction();
    beginSystemAction();
    try { applySettingsToStore(res.settings); } finally { if (!wasSys) endSystemAction(); }
    adoptSettingsFromServer(res.settings, cp.projectId);
  }
  const staleFrameIds = new Set(res.stale_frames ?? []);
  const acceptedIds = frames
    .map((f) => f.id)
    .filter((id) => !(res.rejected_frames ?? []).some((r) => r.id === id))
    .filter((id) => !staleFrameIds.has(id));   // sent, but the server's was newer
  trace(`  server accepted: ${acceptedIds.map((i) => i.slice(0, 6)).join(',') || '(none)'}`);
  const rejected = res.rejected_frames ?? [];
  if (rejected.length > 0) {
    trace(`  server refused: ${rejected.map((r) => r.id.slice(0, 6)).join(',')}`);
  }
  // Record counts after a successful push so the next guard comparisons are accurate.
  _lastKnownImageCount = countCurrentImages();
  _lastKnownFrameCount = state().frames.length;
  // Clear the tombstones THIS push carried; anything recorded since stays.
  {
    const carried = new Set(sentTombstones.map((t) => t.id));
    _pendingTombstones = _pendingTombstones.filter((t) => !carried.has(t.id));
    if (_pendingTombstones.length > 0) {
      trace(`  ${_pendingTombstones.length} deletion(s) recorded while the push was in the air — sending again`);
      markSomethingToSend();
    }
  }

  // Store fingerprints for all frames (including clean ones) so the next
  // push can detect what changed. We store ALL frames, not just dirty ones,
  // so that the full snapshot is available for comparison.
  // Record what the server now has — but NOT the frames it refused. Recording
  // those marked them as sent, which quietly undid the refusal: the frame was
  // never pushed again and the other device never saw it.
  const refusedIds = new Set(rejected.map((r) => r.id));
  _lastPushedFingerprints.clear();
  for (const [k, v] of currentFingerprints) {
    if (refusedIds.has(k)) continue;
    // A frame the server would not take because ours was older is NOT what the
    // server holds, so recording it as such would make this device believe it
    // is in sync while showing something else.
    if (staleFrameIds.has(k)) continue;
    _lastPushedFingerprints.set(k, v);
  }
  // The project's settings went up with it — THE ONES THAT WENT UP (#510).
  // This read the state AFTER the push. A change made while the push was in
  // the air (the second of three strip renames, run 206) was then remembered
  // as sent, and the "sending again" push said "nothing changed". The blob was
  // built from `s`, so `s` is what the server holds.
  _lastPushedMeta = projectMetaFingerprint(s);
  _lastPushedName = cp.name;

  // ---------------------------------------------------------------------------
  // Persist server IDs + r2Keys back to the Zustand store so the next push
  // reuses them and the diff-based pull can match frames by UUID.
  //
  // AS A SYSTEM ACTION (25 Oct). This write-back is the push's own bookkeeping,
  // but the store's listener took it for the user's work: "something changed
  // while the push was in the air — sending again", the same shot went up a
  // second time, that write-back counted again, and a third push found nothing.
  // Roman's log: every photo pushed three times. Bookkeeping is not work.
  // ---------------------------------------------------------------------------
  const wasSystem = isSystemAction();
  beginSystemAction();
  try {
  useStore.setState((prev) => {
    const updatedFrames = prev.frames.map((f) => {
      const upd = frameIdUpdates.find((u) => u.localId === f.id);
      if (!upd) return f;
      const patched = { ...f, serverFrameId: upd.serverFrameId, serverMainVersionId: upd.serverMainVersionId };
      // Check if this frame's main image was uploaded — store r2Key
      const mainUpload = uploadedR2Keys.get(upd.serverMainVersionId);
      if (mainUpload?.task._isMain) patched.r2Key = mainUpload.r2Key;
      return patched;
    });

    const updatedStripVersions = { ...prev.stripVersions };
    for (const vu of versionIdUpdates) {
      // BY NAME, NEVER BY PLACE (13 Dec — see "A VERSION KEEPS ITS NAME"). The
      // version carries its name since before the push; all that is left to
      // write is where its picture now lies on the server. A version that is no
      // longer there (deleted meanwhile) is simply not found.
      const r2Info = uploadedR2Keys.get(vu.serverVersionId);
      if (!r2Info) continue;
      const stripMap = updatedStripVersions[vu.stripType];
      if (!stripMap) continue;
      const vers = stripMap[vu.localFrameId];
      if (!vers) continue;
      const at = vers.findIndex((v) => v.serverVersionId === vu.serverVersionId);
      if (at < 0) continue;
      const updatedVers = [...vers];
      updatedVers[at] = { ...vers[at], r2Key: r2Info.r2Key };
      updatedStripVersions[vu.stripType] = { ...stripMap, [vu.localFrameId]: updatedVers };
    }

    return {
      frames: updatedFrames,
      stripVersions: updatedStripVersions,
      // Legacy aliases point to same objects
      versions: updatedStripVersions.ver || prev.versions,
      floorVersions: updatedStripVersions.floor || prev.floorVersions,
      refsVersions: updatedStripVersions.refs || prev.refsVersions,
    };
  });
  } finally { if (!wasSystem) endSystemAction(); }

  // #395's after-the-push comparison is GONE (#399).
  //
  // It marked any frame that no longer matched the copy that went up as unsent,
  // and stamped it. The intention was right — a rename typed during a round trip
  // should not be recorded as sent — but the effect was churn: each push stamped
  // the frame anew, which made it differ again, which pushed again. Roman's log
  // shows one frame going up three times in eleven seconds with a later time
  // each round, and the name flickering back whenever a fetch landed in the
  // middle of it.
  //
  // What remains of #395 is the half that cannot churn: a frame has a real
  // change time from the moment it is made, filed under its local number until
  // the server id arrives, and the push READS that time instead of sending zero.
  // A rename made during a round trip therefore still carries an honest time and
  // still wins — without anything being pushed twice to achieve it.

  // LAST: ask about anything the server is holding a decision on. The server
  // kept the refused version, so this asks from its list rather than from this
  // one response — which means any device can answer, not only this one.
  // Anything the server would not take because ours was older: fetch its copy
  // now. Without this the device sits on a stale frame with nothing to trigger
  // a pull — its own push moved the project's timestamp, so it believes it is
  // up to date, and even reloading restores the same stale copy.
  if (staleCount > 0) {
    // A LOG LINE, NOT A FIX (#463). This is item 8 — the one forced fetch that
    // can land while a hand is drawing, because it fires on its own from an
    // autosave with nobody touching anything. Roman's question for it, agreed
    // and unchanged: "does it need to happen this second, or can it wait the
    // few seconds until the hand stops?" We cannot answer that until we know
    // how often it fires while the hand IS busy. So: watch first, decide after.
    const since = msSinceLastStroke();
    trace(`  forced fetch after a stale push · hand busy=${handIsBusy()}`
      + ` · last stroke ${since === Infinity ? 'never' : `${Math.round(since / 1000)}s ago`}`);
    lastKnownUpdatedAt = 0;
    // NOT WHILE THE HAND IS ON THE PAGE (#499). Roman's log, 10 September:
    // four pushes in a row, each "older than the server", each followed by
    // this fetch with the last stroke 0–2 seconds ago — and the frame being
    // drawn on was rebuilt from the copy pushed a second earlier, so the
    // strokes made in between were gone. The marks are zero now (here and
    // above), so the next ordinary fetch — heartbeat, focus — sees "newer" and
    // takes it, and that fetch waits for the hand like every other. Nothing
    // is lost by waiting; the server keeps its copy.
    if (handIsBusy()) {
      trace('  …waiting for the hand to stop before fetching it');
    } else {
      await tryPullFromCloud(true);
      // AND IF THE FETCH HAD NOTHING NEWER, WHAT IS HERE IS THE SERVER'S COPY
      // (#510, run 222). The fetch asks for rows newer than the last pull —
      // and the refused shots' server copies arrived in that pull already;
      // only the record of them matching was thrown away above. With nothing
      // to rebuild, nothing re-recorded them, and the next push sent the same
      // shots again, refused again, for ever (1,673 pushes in nine minutes).
      // A shot the fetch brought nothing newer for is recorded as matching.
      const s2 = state();
      let recorded = 0;
      s2.frames.forEach((f, i) => {
        if (!f.serverFrameId || !staleFrameIds.has(f.serverFrameId)) return;
        if (_lastPushedFingerprints.has(f.serverFrameId)) return;   // the rebuild recorded it
        _lastPushedFingerprints.set(f.serverFrameId, frameFingerprint(f, i, s2));
        recorded++;
      });
      if (recorded > 0) trace(`  ${recorded} refused shot(s) recorded as the server's copy — nothing newer to fetch`);
    }
  }

  // Anything the server refused is simply fetched, above. There is no question
  // to ask: a main frame has settled by TIME since #303 (#410).
  void rejected;
}

/**
 * Apply cloud project tree to the local store.
 * @param tree - The cloud project tree to apply.
 * @param keepLocalFrameIds - Optional set of server frame UUIDs to keep locally.
 *   When provided, frames whose server ID is in this set will preserve their
 *   local version (image, strokes, versions) instead of taking the cloud version.
 *   This enables per-frame merge: dirty frames stay local, clean frames take cloud.
 */
/**
 * PREVIEWS STAND ON THE CARDS FIRST (lazy loading, 13 Nov). For every picture
 * still to come: its small preview from this device, else from the server,
 * six at a time. Shown only — see lazyPictures.ts.
 */
async function standInsFirst(keys: string[], token: string, stop: () => boolean, redraw: (key: string) => void): Promise<void> {
  try {
    const want = [...new Set(keys)].filter((k) => !hasStandIn(k));
    if (want.length === 0) return;
    const { allPreviews } = await import('./pictsStore');
    const onDevice = new Map<string, ArrayBuffer>();
    for (const r of await allPreviews()) if (r.r2Key) onDevice.set(r.r2Key, r.bytes);
    if (stop()) return;
    let fromDevice = 0, fromServer = 0;
    const missing: string[] = [];
    for (const k of want) {
      const b = onDevice.get(k);
      if (b) { setStandIn(k, b); fromDevice++; redraw(k); } else missing.push(k);
    }
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < missing.length) {
        const k = missing[next++];
        if (stop() || navigator.onLine === false) return;
        try {
          const res = await fetch(`${API_BASE_URL}/thumbs/${k}`, { headers: { Authorization: `Bearer ${token}` } });
          if (!res.ok) continue;                       // an older picture without a preview: its card waits for the picture itself
          const bytes = await res.arrayBuffer();
          if (stop()) return;
          setStandIn(k, bytes);
          fromServer++;
          redraw(k);
        } catch { /* its card waits for the picture itself */ }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    if (!stop()) trace(`  previews on the cards: ${fromDevice} from this device, ${fromServer} from the server, ${want.length - fromDevice - fromServer} without one`);
  } catch { /* previews are a comfort; the pictures come anyway */ }
}

/** Server ids of shots that, after the last pull, hold a version the server
 *  has not got (#533). Read by the pull's bookkeeping right after applying. */
const _framesWithKeptVersions = new Set<string>();

async function applyCloudTreeToStore(
  tree: CloudProjectTree,
  keepLocalFrameIds?: ReadonlySet<string>,
  onImageProgress?: (loaded: number, total: number) => void,
  // LAZY LOADING (13 Nov): when a project is OPENED, the call returns once its
  // shots are on the screen; the pictures follow in the background.
  // `theCallerDraws` (16 Nov): a fetch draws the project itself, once, when
  // everything is in and the view is put back — see "ONE FETCH, ONE REDRAW".
  opts?: { picturesInBackground?: boolean; theCallerDraws?: boolean },
): Promise<void> {
  const background = opts?.picturesInBackground === true;
  const theCallerDraws = opts?.theCallerDraws === true;
  // ANOTHER PROJECT'S MEMORY MUST NOT JUDGE THIS ONE (22 Sept, run 320).
  //
  // Roman's iPad, 21 Sept: opened a project, deleted it while open, opened
  // Workflow → the renamed actors, the category and the location were back
  // to ACTOR 1, TALENTS, LOCATION 1 — on every device, because the iPad then
  // pushed them. The empty screen after the delete had been stamped by the
  // local save as "changed just now" (default names, no project), and the
  // NEEDS categories, the locations and the strip names carry the same fixed
  // names in every project. So when Workflow arrived, the merge below asked
  // "is mine newer and unsent?" of a memory that was not Workflow's at all,
  // answered yes, and put the defaults back over the renames:
  //
  //     setting needCategory/tab_talents: PUT BACK mine@11:46:16 over theirs@11:45:50
  //
  // #490 found the same thing for the story flow on the pull path and moved
  // the forgetting before the judging; opening a project from the list never
  // got that. It is here now, before anything is captured or weighed: a
  // memory that belongs to a different project (or to no project) is emptied
  // first. A pull of the SAME project is untouched.
  forgetAnotherProjectsSettings(tree.project.id);
  // What this device is holding BEFORE any of this runs. The rebuild below
  // takes groups, setups, needs, shooting orders and the arrangement straight
  // from the project's metadata blob — the old whole-project layer — and the
  // per-item merge that follows can then only decline to overwrite what has
  // already been overwritten. This is what makes putting it back possible (#323).
  const mySettingsBefore = captureMySettings();

  // WHICH VERSION EACH CARD WAS SHOWING (#341).
  //
  // A pull rebuilt these from nothing: every card went back to its first tab and
  // stopped showing the version inline. So taking a photograph in 3x2 — which
  // deliberately switches the card to show what you just took — looked fine for
  // a second and then flicked back to the main frame the moment it synced. The
  // photograph was never in danger; the view simply changed under the user.
  //
  // Which version you are looking at is not the project. It belongs to this
  // screen, this minute, and a sync has no business touching it.
  /** The screen as the user has it, so a pull cannot rearrange it (#347). */
  const prevView = (() => {
    const st = state();
    return {
      currentViewMode: st.currentViewMode,
      fsOverlayActive: st.fsOverlayActive,
      ovExpandedFid: st.ovExpandedFid,
      showText: st.showText,
      sortMode: st.sortMode,
      sortEditingId: st.sortEditingId,
      setupMode: st.setupMode,
      activeSetupId: st.activeSetupId,
      activeGroupId: st.activeGroupId,
      drawActive: st.drawActive,
      drawWidth: st.drawWidth,
      drawEraser: st.drawEraser,
      reorderFid: st.reorderFid,
      verReorderFid: st.verReorderFid,
      verReorderStrip: st.verReorderStrip,
      stripClipboard: st.stripClipboard,
      // ...NOR THE CARD LOAD WAS PRESSED ON (#533, run 307). With the file
      // picker open, a pull cleared this; the pictures chosen a second later
      // had nowhere to go and were dropped without a word.
      imgTarget: st.imgTarget,
      mainImgTarget: st.mainImgTarget,
      activeSortOrderId: st.activeSortOrderId,
      activeStrips: st.activeStrips,
    };
  })();

  /** What a given server frame was showing before the pull (#352). */
  const wasViewingByServerId = (sid: string | undefined) =>
    (sid ? viewedBefore.get(sid) : undefined);

  const viewedBefore = (() => {
    const st = state();
    const byServerId = new Map<string, { tab: Record<string, number>; cc: Record<string, number> }>();
    for (const f of st.frames) {
      if (!f.serverFrameId) continue;
      byServerId.set(f.serverFrameId, {
        tab: {
          ver: st.stripActiveTab.ver?.[f.id] ?? 0,
          floor: st.stripActiveTab.floor?.[f.id] ?? 0,
          refs: st.stripActiveTab.refs?.[f.id] ?? 0,
        },
        cc: {
          ver: st.stripCrossCompare.ver?.[f.id] ?? -1,
          floor: st.stripCrossCompare.floor?.[f.id] ?? -1,
          refs: st.stripCrossCompare.refs?.[f.id] ?? -1,
        },
      });
    }
    return byServerId;
  })();
  /** Which version each card should go back to showing, once the new lists
   *  exist to measure against (#341). */
  const wantedCC: Record<'ver' | 'floor' | 'refs', Record<number, number | undefined>> =
    { ver: {}, floor: {}, refs: {} };

  // WHAT THE SERVER HAS ALREADY TAKEN — READ BEFORE IT IS THROWN AWAY (#417).
  //
  // The line below empties this record, and three hundred lines further down
  // the rescue asks it "was this frame ever pushed?" to tell unsent work from a
  // frame that belongs somewhere else. By then the answer is always "never",
  // so EVERY leftover frame in the store was kept — including the frames of the
  // project that was open a minute ago. They were then pushed under the new
  // project's id, which re-parents them on the server, which is why it survived
  // a reload. Roman watched one project go 9 → 21 → 29 → 33 frames.
  //
  // The guard was written in #405 and disarmed by this very function. Read it
  // first, and ask the copy.
  const alreadyOnServer = new Set(_lastPushedFingerprints.keys());

  // After pulling cloud data, clear fingerprints so the next push
  // recomputes from scratch (the state changed underneath us).
  clearPushedFingerprints();

  // A FRAME KEEPS THE NUMBER IT ALREADY HAS (#406).
  //
  // This used to hand out fresh local numbers to everything on every pull —
  // `let nextId = 1` and count up. The numbers are what every button, every
  // open editor and every per-frame map is written in, so after a sync the card
  // you tapped could be a different frame. Roman renamed what looked like two
  // frames and hit the same one twice; the log shows local 25 meaning 4d481e at
  // one moment and ec96a0 twelve seconds later.
  //
  // There is no reason for it any more. Since #405 a frame has a permanent id
  // from the moment it is made, so a frame the device already holds keeps its
  // number, and only frames this device has never seen are given new ones.
  const framesHeldNow = useStore.getState().frames;
  const heldNumbers = new Map<string, number>();
  for (const f of framesHeldNow) if (f.serverFrameId) heldNumbers.set(f.serverFrameId, f.id);
  let nextId = Math.max(0, ...framesHeldNow.map((f) => f.id)) + 1;
  const takeNumberFor = (serverId: string | undefined): number => {
    const had = serverId ? heldNumbers.get(serverId) : undefined;
    return had !== undefined ? had : nextId++;
  };
  const newFrames: Frame[] = [];

  // ---------------------------------------------------------------------------
  // DIFF-AND-PATCH: Build lookups from current local state so we can carry
  // forward images that haven't changed (same r2Key). This avoids wiping
  // images to null and re-fetching them, eliminating the dangerous empty window.
  // ---------------------------------------------------------------------------
  const prev = useStore.getState();
  const existingFrameByServerId = new Map<string, Frame>();
  for (const f of prev.frames) {
    if (f.serverFrameId) existingFrameByServerId.set(f.serverFrameId, f);
  }
  const existingVersionByServerId = new Map<string, Version>();
  for (const stripId of Object.keys(prev.stripVersions)) {
    const map = prev.stripVersions[stripId];
    if (!map) continue;
    for (const fid of Object.keys(map)) {
      const vers = map[+fid];
      if (!vers) continue;
      for (const v of vers) {
        if (v.serverVersionId) existingVersionByServerId.set(v.serverVersionId, v);
      }
    }
  }

  // Per-strip version/tab maps
  const verVersions: Record<number, Version[]> = {};
  const floorVersions: Record<number, Version[]> = {};
  const refsVersions: Record<number, Version[]> = {};
  const verActiveTab: Record<number, number> = {};
  const floorActiveTab: Record<number, number> = {};
  const refsActiveTab: Record<number, number> = {};

  const stripsSorted = [...tree.strips].sort((a, b) => a.sort_order - b.sort_order);
  // Learn what the server's timestamp is for every frame it just gave us.
  for (const f of tree.frames) _serverFrameTimes.set(f.id, f.updated_at);

  const framesByStrip = new Map<string, typeof tree.frames>();
  for (const f of tree.frames) {
    if (!framesByStrip.has(f.strip_id)) framesByStrip.set(f.strip_id, []);
    framesByStrip.get(f.strip_id)!.push(f);
  }
  const versionsByFrame = new Map<string, typeof tree.versions>();
  for (const v of tree.versions) {
    if (!versionsByFrame.has(v.frame_id)) versionsByFrame.set(v.frame_id, []);
    versionsByFrame.get(v.frame_id)!.push(v);
  }
  const drawingByVersion = new Map<string, string>();
  for (const d of tree.drawings) drawingByVersion.set(d.version_id, d.drawing_data);

  // Build image lookup: version_id → r2_key
  const imageByVersion = new Map<string, string>();
  // DELETED IN THE LIBRARY (28 Oct): the card's picture row stays, marked; no
  // file to fetch, the card says "You deleted this picture".
  const pictureDeletedFor = new Set<string>();
  for (const img of tree.images) {
    if (img.deleted_at) { pictureDeletedFor.add(img.version_id); continue; }
    imageByVersion.set(img.version_id, img.r2_key);
  }
  if (pictureDeletedFor.size) trace(`  pictures deleted in the library: ${pictureDeletedFor.size} card(s) say so`);

  // ---------------------------------------------------------------------------
  // TOMBSTONES: Build a set of entity IDs that were explicitly deleted.
  // Combines server-side tombstones (from other devices) and local pending
  // tombstones (deletions on this device not yet pushed). Any frame or version
  // whose server ID is in this set gets filtered out during structure build.
  // ---------------------------------------------------------------------------
  /**
   * ONE DECISION PER VERSION (#514). Whatever happened to the shot's own record,
   * its versions are settled one by one: a version only this device holds
   * stays (drawn here, not sent yet); a version both hold takes the later by
   * its own time; a version deleted elsewhere goes. `built` is the server's
   * side already turned into local versions; `local` is what this device had.
   */
  // VERSIONS THE MERGE KEPT AS MINE (#518, run 274). The stamp after a pull
  // dates every version the server sent with the server's time — right for
  // what was taken from the server, wrong for a version this device had just
  // changed and the merge KEPT: an untag made in the second before a pull was
  // dated with the server's old time, went up as "not newer", and the other
  // device kept its tag. Frames kept local were already left out; versions
  // kept local are now too.
  const keptMineVersionIds = new Set<string>();
  // SHOTS THAT ENDED UP HOLDING A VERSION THE SERVER HAS NOT GOT (#533, run
  // 312): a version only this device holds, or one the merge kept as mine.
  // The pull's bookkeeping below must not record such a shot as "matching
  // the server", or nothing sends it until some unrelated edit does.
  _framesWithKeptVersions.clear();
  let _keptInThisShot = false;
  // WHICH VERSIONS, AND WHY (16 Nov). Roman's iPad sends the same five shots of
  // WF 7 again at every opening ("5 shot(s) hold a version the server has not
  // got") — 12:21, 13:39, 13:56, 14:05 — gets 350 rows back and draws the whole
  // project for it. The line said how many shots, never which version or why.
  const _keptWhy: string[] = [];
  const mergeVersionsPerVersion = (
    built: Version[],
    local: Version[] | undefined,
    cloudTime: (serverVersionId: string) => number | undefined,
    tombstoned: ReadonlySet<string>,
    cloudTag: (serverVersionId: string) => string | undefined = () => undefined,
  ): Version[] => {
    if (!local || local.length === 0) return built;
    const out = [...built];
    for (const lv of local) {
      if (!lv.serverVersionId) continue;                               // nothing to match it by
      if (tombstoned.has(lv.serverVersionId)) continue;               // deleted elsewhere
      const i = out.findIndex((v) => v.serverVersionId === lv.serverVersionId);
      if (i < 0) {
        // The server does not hold it. Blank placeholders are nothing (#358);
        // anything with work on it was made here and not sent — it stays.
        const blank = lv.type === 'empty' && !(lv.strokes && lv.strokes.length > 0) && !lv.bgImage
          && !lv.r2Key && !lv.note && !lv.setupTagged && !lv.hidden && !versionStars(lv);
        if (!blank) {
          out.push(lv); _keptInThisShot = true;
          _keptWhy.push(`${lv.serverVersionId.slice(0, 6)} "${lv.label || '?'}" NOT IN THE ANSWER · ${lv.type}${lv.r2Key ? ' · picture ' + lv.r2Key.split('/').pop()!.slice(0, 8) : lv.bgImage ? ' · picture not sent yet' : ''}${(lv as { pictureDeleted?: boolean }).pictureDeleted ? ' · picture deleted' : ''}${lv.setupTagged ? ' · tag ' + lv.setupTagged : ''}${lv.hidden ? ' · hidden' : ''}${lv.strokes?.length ? ' · ' + lv.strokes.length + ' stroke(s)' : ''}`);
        }
        continue;
      }
      const mineAt = versionChangedAt(lv.serverVersionId);
      const theirsAt = cloudTime(lv.serverVersionId);
      // Same rule as a frame: the later change wins; a copy that knows when it
      // changed beats one that does not; a tie keeps the local one.
      const takeMine = theirsAt === undefined ? true : mineAt === undefined ? false : mineAt >= theirsAt;
      // The built version has no tag yet — the row's tag is put on afterwards —
      // so ask the row itself.
      const theirTag = cloudTag(lv.serverVersionId) ?? 'none';
      if ((lv.setupTagged ?? 'none') !== theirTag) {
        trace(`    version ${lv.serverVersionId.slice(0, 6)}: tag mine "${lv.setupTagged ?? 'none'}" theirs "${theirTag}" · mine@${mineAt ?? 'none'} theirs@${theirsAt ?? 'none'} → ${takeMine ? 'keeping mine' : 'taking theirs'}`);
      }
      if (takeMine) {
        keptMineVersionIds.add(lv.serverVersionId);
        // Kept as mine AND different from theirs: the server has not got it.
        if (theirsAt === undefined || (mineAt !== undefined && mineAt > theirsAt)) {
          _keptInThisShot = true;
          _keptWhy.push(`${lv.serverVersionId.slice(0, 6)} "${lv.label || '?'}" MINE IS LATER · mine@${mineAt ?? 'none'} theirs@${theirsAt ?? 'none'}`);
        }
        out[i] = { ...lv, id: out[i].id, bgImage: lv.bgImage ?? out[i].bgImage };
      }
    }
    return out;
  };

  const tombstonedIds = new Set<string>();
  if (tree.deletions) {
    for (const d of tree.deletions) tombstonedIds.add(d.entity_id);
    if (tree.deletions.length) trace(`  deletions arrived: ${tree.deletions.map((d) => `${d.entity_type} ${d.entity_id.slice(0, 6)}`).join(', ')}`);
  }
  for (const t of _pendingTombstones) tombstonedIds.add(t.entity_id);

  // Track which local frame/version needs an image fetched from R2.
  // We'll apply structure first, then fill images in asynchronously.
  const mainImageTasks: Array<{ localId: number; r2Key: string }> = [];
  // strip → localId → versionIdx → r2Key
  type VersionImageTask = { strip: string; localId: number; versionIdx: number; r2Key: string };
  const versionImageTasks: VersionImageTask[] = [];

  // Map server frame UUID → local numeric id (for group remapping on download)
  const serverToLocalFrame = new Map<string, number>();

  for (const strip of stripsSorted) {
    const stripFrames = (framesByStrip.get(strip.id) ?? []).sort((a, b) => a.sort_order - b.sort_order);
    for (const sf of stripFrames) {
      // TOMBSTONE: skip frames that were explicitly deleted
      if (tombstonedIds.has(sf.id)) continue;

      const localId = takeNumberFor(sf.id);
      serverToLocalFrame.set(sf.id, localId);

      // A NAME ARRIVING DIFFERENT FROM THE ONE ON SCREEN (#404).
      //
      // "I renamed it and it came back" has to be visible at the moment it
      // happens, and from the app rather than from me guessing. This says which
      // frame, what this device calls it, what arrived, and whether this device
      // was holding it as unsent — which is what decides who wins.
      {
        const mine = existingFrameByServerId.get(sf.id);
        const theirs = sf.label ?? '';
        if (mine && (mine.label ?? '') !== theirs) {
          trace(`  name differs on ${sf.id.slice(0, 6)}: mine "${mine.label}" · `
            + `arrived "${theirs}" · ${keepLocalFrameIds?.has(sf.id) ? 'KEEPING MINE' : 'TAKING THEIRS'}`);
        }
      }

      // PER-FRAME MERGE: if this frame was modified locally (dirty), keep the
      // local version entirely — image, strokes, versions. Skip cloud data.
      if (keepLocalFrameIds?.has(sf.id)) {
        const existingFrame = existingFrameByServerId.get(sf.id);
        trace(`    keep-local ${sf.id.slice(0, 6)}: local frame ${existingFrame ? 'FOUND' : 'MISSING — falling through to cloud'}`);
        if (existingFrame) {
          newFrames.push({ ...existingFrame, id: localId });
          // Preserve local versions for all strips
          for (const stripId of Object.keys(prev.stripVersions)) {
            const map = prev.stripVersions[stripId];
            if (map && map[existingFrame.id]) {
              const target = stripId === 'ver' ? verVersions
                : stripId === 'floor' ? floorVersions
                : stripId === 'refs' ? refsVersions : null;
              if (target) {
                // ...BUT NOT A VERSION THE OTHER DEVICE DELETED (run 615, BIG DAY
                // part 4). Keeping this shot's own work does not mean keeping a
                // version whose deletion has just arrived: the untag made on the
                // desktop took its copy off shot 2, the iPad held unsent work on
                // that shot, kept everything — and showed the copy for ever.
                const kept = map[existingFrame.id].filter((v) => !(v.serverVersionId && tombstonedIds.has(v.serverVersionId)));
                const gone = map[existingFrame.id].length - kept.length;
                if (gone > 0) trace(`    keep-local ${sf.id.slice(0, 6)}: ${gone} ${stripId} version(s) deleted elsewhere — taken off`);
                if (kept.length > 0) target[localId] = kept.map((v, i) => ({ ...v, id: i + 1 }));
              }
              const tabTarget = stripId === 'ver' ? verActiveTab
                : stripId === 'floor' ? floorActiveTab
                : stripId === 'refs' ? refsActiveTab : null;
              // KEEP SHOWING WHAT IT WAS SHOWING (#352).
              //
              // This forced the card back to its FIRST version. And the frame
              // taking this branch is, by definition, one holding work that has
              // not been sent — which is exactly the frame you photographed a
              // second ago. So: take a photo, the card switches to it, the push
              // goes, the pull comes back, and the card is on version one again.
              // Then the crossCompare below is missing too, so it falls all the
              // way back to the main frame.
              //
              // That is the whole "the photo does not stay" report, and why it
              // happens EVERY time on a photo and only sometimes elsewhere.
              if (tabTarget) {
                const was = wasViewingByServerId(sf.id);
                const want = was ? was.tab[stripId] ?? 0 : 0;
                const have = target?.[localId]?.length ?? 0;
                tabTarget[localId] = (want > 0 && want < have) ? want : 0;
                const cc = was ? was.cc[stripId] ?? -1 : -1;
                if (cc >= 0 && cc < have) {
                  wantedCC[stripId as 'ver' | 'floor' | 'refs'][localId] = cc;
                }
              }
            }
          }

          // ...but ADD versions the cloud has and this device does not.
          //
          // Keeping the local frame used to mean ignoring the cloud copy of it
          // entirely, so a LOOK made on the other device never arrived: the
          // frame came back with only this device's own versions. Keeping our
          // own work does not mean refusing theirs — a version we have never
          // seen is not in competition with anything.
          {
            const cloudVs = (versionsByFrame.get(sf.id) ?? [])
              .filter((v) => v.type !== 'main' && !tombstonedIds.has(v.id));

            // AND THE BLANK ONE STEPS ASIDE (#358).
            //
            // The other half of the same fault. This device may be holding the
            // placeholder it made for itself when the strip was first shown. It
            // has no name from the server, so nothing arriving can ever match
            // it, and the real version was added NEXT TO it — two tabs, both
            // reading "r1", one of them empty. It is not work and it does not
            // compete with work.
            for (const stripId of ['ver', 'floor', 'refs'] as const) {
              const target = stripId === 'ver' ? verVersions
                : stripId === 'floor' ? floorVersions : refsVersions;
              const arriving = cloudVs.some((v) => (v.type.startsWith('floor:') ? 'floor'
                : v.type.startsWith('refs:') ? 'refs' : 'ver') === stripId);
              if (arriving && untouchedStrip(target[localId])) target[localId] = [];
            }

            const wantPicture: Array<{ strip: 'ver' | 'floor' | 'refs'; ver: Version; r2Key: string }> = [];
            for (const sv of cloudVs) {
              const stripId = sv.type.startsWith('floor:') ? 'floor'
                : sv.type.startsWith('refs:') ? 'refs' : 'ver';
              const target = stripId === 'ver' ? verVersions
                : stripId === 'floor' ? floorVersions : refsVersions;
              const list = target[localId] ?? (target[localId] = []);
              const heldAt = list.findIndex((v) => v.serverVersionId === sv.id);
              if (heldAt >= 0) {
                // BOTH HOLD IT: THE LATER ONE BY ITS OWN TIME (#514). The shot's
                // record stayed local, but this version is judged on its own.
                const mineAt = versionChangedAt(sv.id);
                const theirsAt = sv.content_changed_at ?? undefined;
                const takeTheirs = theirsAt !== undefined && (mineAt === undefined || theirsAt > mineAt);
                if ((list[heldAt].setupTagged ?? '') !== (readTagText(sv.tags).setupTagged ?? '')) {
                  trace(`    version ${sv.id.slice(0, 6)}: tag mine "${list[heldAt].setupTagged ?? 'none'}" theirs "${readTagText(sv.tags).setupTagged ?? 'none'}" · mine@${mineAt ?? 'none'} theirs@${theirsAt ?? 'none'} → ${takeTheirs ? 'taking theirs' : 'keeping mine'}`);
                }
                if (!takeTheirs) { keptMineVersionIds.add(sv.id); continue; }
                const held = list[heldAt];
                const colon = sv.type.indexOf(':');
                const raw = colon === -1 ? sv.type : sv.type.slice(colon + 1);
                const key = imageByVersion.get(sv.id);
                const sameImage = key && held.r2Key === key && held.bgImage;
                list[heldAt] = {
                  ...held,
                  label: sv.label ?? '',
                  type: (raw === 'drawing' || raw === 'upload' || raw === 'empty') ? raw as 'drawing' | 'upload' | 'empty' : 'empty',
                  strokes: parseStrokes(drawingByVersion.get(sv.id)),
                  bgImage: pictureDeletedFor.has(sv.id) ? null : (sameImage ? held.bgImage : null),
                  pictureDeleted: pictureDeletedFor.has(sv.id) || undefined,
                  hidden: !!sv.hidden, starred: !!sv.starred, stars: Number(sv.starred) || 0,
                  note: sv.note ?? '', r2Key: key || undefined,
                  // The server's word on the tag, INCLUDING "none" (#516) — or
                  // an untag made elsewhere never arrived here.
                  setupTagged: undefined, copyOf: undefined,
                  ...readTagText(sv.tags),
                };
                if (key && !sameImage) wantPicture.push({ strip: stripId, ver: list[heldAt], r2Key: key });
                continue;
              }

              const colonIdx = sv.type.indexOf(':');
              const rawType = colonIdx === -1 ? sv.type : sv.type.slice(colonIdx + 1);
              const r2Key = imageByVersion.get(sv.id);
              const localVer: import('../store/state').Version = {
                id: list.length + 1,
                label: sv.label ?? '',
                type: (rawType === 'drawing' || rawType === 'upload' || rawType === 'empty')
                  ? rawType as 'drawing' | 'upload' | 'empty' : 'empty' as const,
                strokes: parseStrokes(drawingByVersion.get(sv.id)),
                bgImage: null,
                pictureDeleted: pictureDeletedFor.has(sv.id) || undefined,
                hidden: !!sv.hidden,
                starred: !!sv.starred,
                stars: Number(sv.starred) || 0,
                note: sv.note ?? '',
                serverVersionId: sv.id,
                r2Key: r2Key || undefined,
                ...readTagText(sv.tags),
              };
              list.push(localVer);
              if (r2Key) wantPicture.push({ strip: stripId, ver: localVer, r2Key });
            }
            // IN STAR ORDER (#500), then renumber so the tabs read 1,2,3 — and
            // only THEN ask for the pictures, by the index each version ends
            // up at. Same rule as the star button and as the other branch.
            for (const target of [verVersions, floorVersions, refsVersions]) {
              if (!target[localId]) continue;
              target[localId] = inStarOrder(target[localId], (v) =>
                ({ stars: versionStars(v), tagged: !!v.setupTagged, hidden: !!v.hidden }))
                .map((v, i) => ({ ...v, id: i + 1 }));
            }
            for (const w of wantPicture) {
              const target = w.strip === 'ver' ? verVersions : w.strip === 'floor' ? floorVersions : refsVersions;
              const idx = (target[localId] ?? []).findIndex((v) => v.serverVersionId === w.ver.serverVersionId);
              if (idx >= 0) versionImageTasks.push({ strip: w.strip, localId, versionIdx: idx, r2Key: w.r2Key });
            }
          }
          continue; // the frame itself stays local — its picture and strokes are ours
        }
        // If no existing local frame (shouldn't happen), fall through to cloud
      }

      // BY THEIR PLACE FIRST (#531), then by the time they were sent for rows
      // written before places existed (or by an older app).
      const allVersions = (versionsByFrame.get(sf.id) ?? []).sort((a, b) => {
        const pa = typeof a.sort_order === 'number' ? a.sort_order : Number.MAX_SAFE_INTEGER;
        const pb = typeof b.sort_order === 'number' ? b.sort_order : Number.MAX_SAFE_INTEGER;
        return pa !== pb ? pa - pb : a.updated_at - b.updated_at;
      });

      // THE MAIN PICTURE IS NEVER A VERSION (#497). A frame should have ONE
      // "main"; if the server holds more than one (a device that had forgotten
      // which was its own made another — nothing deletes on a partial push),
      // the first used to be taken as the main and the rest fell through to
      // the ANGLE strip as v1, v2 — Roman's "main frames copied into ANGLE".
      // The newest main is the main; every other main is left out; and it is
      // said in the log, so the cause can be found.
      const mains = allVersions.filter((v) => v.type === 'main');
      const mainV = mains.length > 0 ? mains[mains.length - 1] : undefined;
      if (mains.length > 1) {
        trace(`  ${sf.label || sf.id.slice(0, 6)} arrived with ${mains.length} main pictures — showing the newest, the rest are not versions`);
      }
      const sideVs = allVersions.filter((v) => v.type !== 'main');
      const mainStrokes = mainV ? parseStrokes(drawingByVersion.get(mainV.id)) : [];

      // Check if main version has an image in R2
      const mainR2Key = mainV ? imageByVersion.get(mainV.id) : undefined;
      // DIFF: check if we already have this exact image locally
      const existingFrame = existingFrameByServerId.get(sf.id);
      const mainImageUnchanged = mainR2Key && existingFrame?.r2Key === mainR2Key && existingFrame.src;
      if (mainR2Key && !mainImageUnchanged) mainImageTasks.push({ localId, r2Key: mainR2Key });

      // Parse strip_labels: prefer strip_labels JSON, fall back to version_label
      let stripLabels: Record<string, string> | undefined;
      if (sf.strip_labels) {
        try { stripLabels = JSON.parse(sf.strip_labels); } catch { /* ignore */ }
      }
      if (!stripLabels && sf.version_label) {
        stripLabels = { ver: sf.version_label };
      }

      newFrames.push({
        id: localId,
        // DIFF: carry forward existing image if r2Key matches, otherwise empty (fetched async)
        // Same rule as the versions below (#369): whatever we already hold stays
        // on screen until something better arrives, rather than being wiped and
        // fetched again.
        src: mainV && pictureDeletedFor.has(mainV.id) ? '' : (mainImageUnchanged ? existingFrame!.src : existingFrame?.src ?? ''),
        label: sf.label ?? '',
        stripLabels,
        hidden: !!sf.hidden,
        cropW: sf.crop_w || 16,
        cropH: sf.crop_h || 9,
        strokes: mainStrokes,
        drawMode: mainStrokes.length > 0,
        textContent: sf.text_content ?? '',
        tableData: sf.table_data ? parseTableData(sf.table_data) : null,
        note: sf.note ?? '',
        scribbles: sf.scribbles ? parseScribbles(sf.scribbles) : [],
        // Persist server IDs + r2Key so the diff-based pull can match frames
        serverFrameId: sf.id,
        serverMainVersionId: mainV?.id,
        r2Key: mainR2Key || undefined,
        pictureDeleted: mainV && pictureDeletedFor.has(mainV.id) ? true : undefined,
      });

      // Sort side versions into strips by parsing the type prefix.
      // No prefix → ver strip (backward compat). "floor:xxx" → floor. "refs:xxx" → refs.
      const verVers: typeof sideVs = [];
      const floorVers: typeof sideVs = [];
      const refsVers: typeof sideVs = [];
      for (const sv of sideVs) {
        if (sv.type.startsWith('floor:')) floorVers.push(sv);
        else if (sv.type.startsWith('refs:')) refsVers.push(sv);
        else verVers.push(sv);
      }

      // Helper: map server versions to local Version[] for a specific strip
      const mapVersions = (svList: typeof sideVs, stripName: string) => {
        // TOMBSTONE: filter out versions that were explicitly deleted
        // ...AND IN STAR ORDER (#500), BEFORE they are numbered, so the picture
        // downloads below carry the right index. The server hands versions back
        // in the order it wrote them; the order the person made with the stars
        // is worked out from the ratings, the same way the star button does it.
        const filtered = inStarOrder(svList.filter((sv) => !tombstonedIds.has(sv.id)),
          (sv) => ({ stars: Number(sv.starred) || 0, tagged: !!readTagText(sv.tags).setupTagged, hidden: !!sv.hidden }));
        return filtered.map((sv, j) => {
          const r2Key = imageByVersion.get(sv.id);
          // DIFF: check if we already have this exact image locally
          const existingVer = existingVersionByServerId.get(sv.id);
          const imageUnchanged = r2Key && existingVer?.r2Key === r2Key && existingVer.bgImage;
          if (r2Key && !imageUnchanged) versionImageTasks.push({ strip: stripName, localId, versionIdx: j, r2Key });
          // Strip the prefix from the type to get the raw type
          let rawType = sv.type;
          const colonIdx = rawType.indexOf(':');
          if (colonIdx !== -1) rawType = rawType.slice(colonIdx + 1);
          const localVer: import('../store/state').Version = {
            id: j + 1,
            label: sv.label ?? '',
            type: (rawType === 'drawing' || rawType === 'upload' || rawType === 'empty') ? rawType as 'drawing' | 'upload' | 'empty' : 'empty' as const,
            strokes: parseStrokes(drawingByVersion.get(sv.id)),
            // NEVER THROW AWAY A PICTURE WE ALREADY HAVE (#369).
            //
            // This used to keep the picture only if its server name matched, and
            // set it to NOTHING otherwise — then download it again. A photo just
            // taken has no server name yet, so a rebuild landing in that window
            // did not recognise the app's own picture, threw it away, and left
            // the version blank until the download finished. Roman: "you take a
            // photo and it takes quite a while till it appears as the version…
            // earlier it was immediately, which was much better."
            //
            // Whatever we hold is shown until something better arrives. If the
            // server's copy really is different, the fetch below replaces it a
            // moment later — and replacing a picture with a picture is invisible,
            // where replacing it with nothing is not.
            bgImage: (imageUnchanged ? existingVer!.bgImage : existingVer?.bgImage ?? null) as string | null,
            hidden: !!sv.hidden,
            starred: !!sv.starred,
            stars: Number(sv.starred) || 0,
            note: sv.note ?? '',
            // Persist server ID + r2Key for diff-based sync
            serverVersionId: sv.id,
            r2Key: r2Key || undefined,
            // THE TAG RIDES IN THE ROW, HERE (#516, run 256). It used to be put
            // on afterwards, by a loop over the objects made here — but settle()
            // below copies every version to renumber it, so the tag landed on
            // objects nobody kept. A tag made on the other device never arrived
            // through this path: Roman's pills that "were, then one did not,
            // then again", by hand, on 15 September.
            ...readTagText(sv.tags),
          };
          return localVer;
        });
      };

      {
        const existingFrame = existingFrameByServerId.get(sf.id);
        const cloudTime = (vid: string) => {
          const row = sideVs.find((v) => v.id === vid);
          return row?.content_changed_at ?? undefined;
        };
        const cloudTag = (vid: string) => readTagText(sideVs.find((v) => v.id === vid)?.tags).setupTagged;
        const mine = (strip: string) => (existingFrame ? prev.stripVersions[strip]?.[existingFrame.id] : undefined);
        const settle = (built: Version[], strip: 'ver' | 'floor' | 'refs') =>
          inStarOrder(mergeVersionsPerVersion(built, mine(strip), cloudTime, tombstonedIds, cloudTag),
            (v) => ({ stars: versionStars(v), tagged: !!v.setupTagged, hidden: !!v.hidden }))
            .map((v, i) => ({ ...v, id: i + 1 }));
        _keptInThisShot = false;
        verVersions[localId] = settle(mapVersions(verVers, 'ver'), 'ver');
        floorVersions[localId] = settle(mapVersions(floorVers, 'floor'), 'floor');
        refsVersions[localId] = settle(mapVersions(refsVers, 'refs'), 'refs');
        if (_keptInThisShot) {
          _framesWithKeptVersions.add(sf.id);
          trace(`    shot ${sf.id.slice(0, 6)} "${sf.label ?? ''}" keeps as its own: ${_keptWhy.join(' | ')}`);
        }
        _keptWhy.length = 0;
      }
      // Put back what this card was showing, if it is still there (#341).
      const wasViewing = sf.id ? viewedBefore.get(sf.id) : undefined;
      const clamp = (want: number, have: number) =>
        (want > 0 && want < have ? want : 0);
      verActiveTab[localId] = clamp(wasViewing?.tab.ver ?? 0, verVersions[localId].length);
      floorActiveTab[localId] = clamp(wasViewing?.tab.floor ?? 0, floorVersions[localId].length);
      refsActiveTab[localId] = clamp(wasViewing?.tab.refs ?? 0, refsVersions[localId].length);
      const keepCC = (want: number, have: number) => (want >= 0 && want < have ? want : undefined);
      wantedCC.ver[localId] = keepCC(wasViewing?.cc.ver ?? -1, verVersions[localId].length);
      wantedCC.floor[localId] = keepCC(wasViewing?.cc.floor ?? -1, floorVersions[localId].length);
      wantedCC.refs[localId] = keepCC(wasViewing?.cc.refs ?? -1, refsVersions[localId].length);
    }
  }

  // Parse project metadata to restore stripDefs, groups, portraitMode, nextGroupId
  let restoredStripDefs: import('../store/state').StripDef[] | undefined;
  let restoredColumnNames: import('../store/state').ColumnName[] | undefined;
  let restoredGroups: import('../store/state').FrameGroup[] = [];
  let restoredNextGroupId = 1;
  let restoredSetups: import('../store/state').Setup[] = [];
  let restoredNextSetupId = 1;
  let restoredFrameSetups: Record<string | number, string> = {};
  let restoredStripTagInfoDismissed = false;
  let restoredNeedDefinitions: any = null;
  let restoredFrameNeeds: Record<string, FrameNeedState> = {};
  let restoredFrameNotes: Record<string, FrameNoteState> = {};
  let restoredSortOrders: any[] = [];
  let restoredNextSortOrderId = 1;
  let restoredActiveSortOrderId: string | null = null;
  let restoredStoryFlowBreaks: import('../store/state').SortBreak[] = [];
  let restoredCamAspectRatio: import('../store/state').CamRatioKey = 'canvas';
  let restoredExportMeta: import('../store/state').ExportMeta | null = null;
  let isPortrait = newFrames.length > 0 && newFrames[0].cropH > newFrames[0].cropW;
  // Project kind: falls back to the shape inference above for legacy projects
  let restoredProjectType: ProjectType = isPortrait ? 'portrait' : 'landscape';
  let kindFrom = 'guessed from the first shot';

  if (tree.project.metadata) {
    try {
      const meta = JSON.parse(tree.project.metadata);
      if (meta.stripDefs && Array.isArray(meta.stripDefs)) {
        restoredStripDefs = meta.stripDefs;
        // SAY WHAT ARRIVED AND WHAT WE HOLD (#407).
        //
        // Roman renamed all the strips and only SKETCH travelled. The names live
        // in stripDefs, which rides in the metadata blob. So: what does this
        // device call each strip, and what does the arriving copy call it? If
        // they match, the rename never left the other device; if they differ,
        // something here is throwing the arriving one away.
        {
          const mine = state().stripDefs;
          const line = (restoredStripDefs as { id: string; defaultFrameLabel?: string }[])
            .map((d) => {
              const here = mine.find((m) => m.id === d.id)?.defaultFrameLabel ?? '?';
              return `${d.id}: mine "${here}" arrived "${d.defaultFrameLabel ?? '?'}"`;
            }).join(' | ');
          trace(`  strip names — ${line}`);
        }
        // Migrate old default names → new defaults (preserve user customizations)
        const OLD_LABELS: Record<string, { btn: string; frame: string }> = {
          ver: { btn: 'VERSN', frame: 'vers' },
        };
        for (const def of restoredStripDefs!) {
          const old = OLD_LABELS[def.id];
          const current = DEFAULT_STRIP_DEFS.find((d) => d.id === def.id);
          if (old && current) {
            if (def.buttonLabel === old.btn) def.buttonLabel = current.buttonLabel;
            if (def.defaultFrameLabel === old.frame) def.defaultFrameLabel = current.defaultFrameLabel;
          }
        }
      }
      if (Array.isArray(meta.columnNames) && meta.columnNames.length > 0) {
        restoredColumnNames = meta.columnNames;   // SHOT / NEEDS / NOTES names (#510)
      }
      if (meta.portraitMode != null) {
        isPortrait = !!meta.portraitMode;
        restoredProjectType = isPortrait ? 'portrait' : 'landscape';
      }
      if (meta.projectType === 'landscape' || meta.projectType === 'portrait' || meta.projectType === 'fitting') {
        restoredProjectType = meta.projectType;
        isPortrait = restoredProjectType !== 'landscape';
        kindFrom = "the server's record";
        _serverKind = meta.projectType;
      }
      if (meta.nextGroupId != null) {
        restoredNextGroupId = meta.nextGroupId;
      }
      // Remap group frameIds from server UUIDs back to local numeric IDs
      if (meta.groups && Array.isArray(meta.groups)) {
        restoredGroups = meta.groups.map((g: any) => ({
          id: g.id,
          name: g.name ?? '',
          frameIds: (g.frameIds || []).map((uuid: string) => serverToLocalFrame.get(uuid)).filter((id: number | undefined) => id != null) as number[],
          hiddenFrameIds: (g.hiddenFrameIds || []).map((uuid: string) => serverToLocalFrame.get(uuid)).filter((id: number | undefined) => id != null) as number[],
        }));
      }
      // Restore PDF adjust rects to localStorage (cross-device sync)
      if (meta.pdfAdjustRects && typeof meta.pdfAdjustRects === 'object') {
        const pid = tree.project.id;
        for (const [fileName, data] of Object.entries(meta.pdfAdjustRects)) {
          try {
            localStorage.setItem(`pdfAdjustRects_${pid}_${fileName}`, JSON.stringify(data));
          } catch { /* quota — skip */ }
        }
      }
      // Restore last PDF filename for Adjust tool hint
      if (meta.pdfAdjustLastFile && typeof meta.pdfAdjustLastFile === 'string') {
        try { localStorage.setItem(`pdfAdjustLastFile_${tree.project.id}`, meta.pdfAdjustLastFile); } catch { /* skip */ }
      }
      // Restore setups
      if (meta.setups && Array.isArray(meta.setups)) {
        restoredSetups = meta.setups;
      }
      if (meta.nextSetupId != null) {
        restoredNextSetupId = meta.nextSetupId;
      }
      // Restore frame→setup mapping (keyed by server frame UUID)
      if (meta.frameSetups && typeof meta.frameSetups === 'object') {
        restoredFrameSetups = meta.frameSetups;
      }
      // The project-wide versionTags list is no longer read (#516): a version's
      // tag travels on its own row and is set the moment the version is built
      // from it, judged per version like everything else on it. The list was
      // only rewritten when the settings travelled, so it went stale after an
      // untag and put the old tag back.
      // Restore stripTagInfoDismissed
      if (meta.stripTagInfoDismissed) {
        restoredStripTagInfoDismissed = true;
      }
      // Restore NEEDS definitions and per-frame state
      if (meta.needDefinitions) {
        restoredNeedDefinitions = meta.needDefinitions;
      }
      if (meta.frameNeeds && typeof meta.frameNeeds === 'object') {
        restoredFrameNeeds = meta.frameNeeds;
      }
      if (meta.frameNotes && typeof meta.frameNotes === 'object') {
        restoredFrameNotes = meta.frameNotes;
      }
      // Restore sort orders (remap server UUIDs → local IDs below)
      if (meta.sortOrders && Array.isArray(meta.sortOrders)) {
        restoredSortOrders = meta.sortOrders;
      }
      if (meta.nextSortOrderId != null) {
        restoredNextSortOrderId = meta.nextSortOrderId;
      }
      if (meta.activeSortOrderId != null) {
        restoredActiveSortOrderId = meta.activeSortOrderId;
      }
      if (meta.storyFlowBreaks && Array.isArray(meta.storyFlowBreaks)) {
        restoredStoryFlowBreaks = meta.storyFlowBreaks;
      }
      if (meta.camAspectRatio != null) {
        restoredCamAspectRatio = meta.camAspectRatio;
      }
      if (meta.exportMeta && typeof meta.exportMeta === 'object') {
        restoredExportMeta = meta.exportMeta;
      }
    } catch {
      // Ignore malformed metadata — use defaults
    }
  }

  // Apply frame→setup mapping from metadata (keyed by server frame UUID)
  if (Object.keys(restoredFrameSetups).length > 0) {
    for (const f of newFrames) {
      // Try server UUID key first (new format), fall back to local ID (legacy)
      const sid = (f.serverFrameId && restoredFrameSetups[f.serverFrameId])
        || restoredFrameSetups[f.id];
      if (sid) f.setupId = sid;
    }
  }

  // Remap per-frame needs from server UUIDs back to local IDs
  /**
   * WHICH NEEDS TAB YOU ARE LOOKING AT IS YOURS, NOT THE PROJECT'S (#390).
   *
   * activeTabId rides along inside a frame's needs, so an arriving copy carried
   * whichever tab the other device — or this one, a moment ago — happened to be
   * on, and put you there. It never showed until #388 made a rename push at
   * once: rename something in TALENTS, the push goes, the fetch comes back, and
   * the card jumps to SHOOT while you are still looking at it.
   *
   * The same decision as #355 for shooting orders: what you have OPEN belongs to
   * the device, not to the project. Everything else in the needs still arrives
   * normally — only the tab you are standing on is kept.
   */
  const keepMyTab = (fid: number, arriving: FrameNeedState): FrameNeedState => {
    const mine = state().frameNeeds[fid]?.activeTabId;
    return mine ? { ...arriving, activeTabId: mine } : arriving;
  };

  const localFrameNeeds: Record<number, FrameNeedState> = {};
  if (Object.keys(restoredFrameNeeds).length > 0) {
    for (const [uuid, needState] of Object.entries(restoredFrameNeeds)) {
      const localId = serverToLocalFrame.get(uuid);
      if (localId != null) localFrameNeeds[localId] = keepMyTab(localId, needState);
    }
  }
  const localFrameNotes: Record<number, FrameNoteState> = {};
  if (Object.keys(restoredFrameNotes).length > 0) {
    for (const [uuid, noteState] of Object.entries(restoredFrameNotes)) {
      const localId = serverToLocalFrame.get(uuid);
      if (localId != null) localFrameNotes[localId] = noteState;
    }
  }

  // The frame's OWN needs, notes and setup win over the project-wide list.
  // The list is still read first so nothing written by an older build is lost;
  // whatever is on the frame then overrides it. Once every device has pushed
  // once, the list is dead weight and comes out.
  // (Version tags: set where the version is built from its row — see
  // mapVersions and the kept-local branch. Nothing is put on afterwards, so a
  // tag the merge decided to keep local stays kept.)

  for (const cf of tree.frames) {
    const localId = serverToLocalFrame.get(cf.id);
    if (localId == null) continue;
    if (cf.needs) {
      try {
        localFrameNeeds[localId] = keepMyTab(localId, JSON.parse(cf.needs) as FrameNeedState);
      } catch { /* keep the list's copy */ }
    }
    if (cf.notes) {
      try { localFrameNotes[localId] = JSON.parse(cf.notes) as FrameNoteState; } catch { /* keep the list's copy */ }
    }
    if (cf.setup_id) {
      const nf = newFrames.find((x) => x.serverFrameId === cf.id);
      if (nf) nf.setupId = cf.setup_id;
    }
  }

  // Remap sort order frameOrder arrays from server UUIDs → local IDs
  const localSortOrders: import('../store/state').SortOrder[] = restoredSortOrders.map((o: any) => {
    const mapped: import('../store/state').SortOrder = {
      id: o.id,
      name: o.name ?? '',
      description: o.description ?? '',
      frameOrder: (o.frameOrder || []).map((uuid: string) => serverToLocalFrame.get(uuid)).filter((id: number | undefined) => id != null) as number[],
      breaks: o.breaks ?? [],
    };
    // ...and is taken back off the wire (#382). Same reason as the sending
    // side: this is built field by field, so an unnamed field is lost.
    if (o.groupId != null) mapped.groupId = o.groupId;
    if (o.bracketTree) mapped.bracketTree = remapBracketIds(o.bracketTree, serverToLocalFrame) as BracketNodeData | undefined;
    if (o.sortedSnapshot) mapped.sortedSnapshot = (o.sortedSnapshot as string[]).map((uuid) => serverToLocalFrame.get(uuid)).filter((id: number | undefined) => id != null) as number[];
    return mapped;
  });

  // A FRAME THE SERVER HAS NEVER HEARD OF STAYS, NEXT TO THE FRAME IT FOLLOWS
  // (#405).
  //
  // newFrames is built from the SERVER's frames, so anything the server does not
  // know about is simply absent from it. Until now that was safe by accident: a
  // frame with no id could not be pushed, so the pull was held back until it had
  // been. Now a frame has its id from the moment it is made, and that accident
  // no longer protects it — so this does, on purpose.
  //
  // It is put back where it is on screen: after the frame it currently follows.
  // Roman's rule for a frame the arrangement cannot name yet — keep it close,
  // and let him move it if he wants it elsewhere.
  {
    // AND ONLY FOR THE PROJECT WE ARE ACTUALLY IN (#417).
    //
    // Opening another project applies its tree while the app still believes it
    // is in the old one — setCurrentProject comes afterwards. So a mismatch
    // here means "these frames on screen belong to something else", and none of
    // them are unsent work of the project arriving. Rescuing across that line is
    // how one project's shots ended up in another.
    const applyingTo = tree.project?.id ?? null;
    const standingIn = getCurrentProject().projectId ?? null;
    const sameProject = applyingTo !== null && applyingTo === standingIn;
    if (!sameProject && prev.frames.length > 0) {
      trace(`  not keeping ${prev.frames.length} frame(s) of another project`
        + ` (in ${standingIn?.slice(0, 6) ?? 'none'}, applying ${applyingTo?.slice(0, 6) ?? '?'})`);
    }

    const arrived = new Set(newFrames.map((f) => f.serverFrameId).filter(Boolean) as string[]);
    // NOT EVERY ABSENT FRAME IS A NEW ONE.
    //
    // "The server does not have it" means two opposite things: never sent, or
    // DELETED somewhere else. The first version of this kept both, and brought a
    // frame the other device had deleted straight back from the dead — caught by
    // 05-away-and-late within a minute.
    //
    // Never sent means: no fingerprint was ever recorded for it, because that is
    // only written after the server has taken it. And a tombstoned frame is
    // deliberately gone, whatever else is true.
    const missing = !sameProject ? [] : prev.frames.filter((f) => f.serverFrameId
      && !arrived.has(f.serverFrameId)
      && !tombstonedIds.has(f.serverFrameId)
      && !alreadyOnServer.has(f.serverFrameId));   // the copy — see #417 above
    for (const f of missing) {
      const wasAt = prev.frames.indexOf(f);
      const follows = prev.frames[wasAt - 1]?.serverFrameId;
      const at = follows ? newFrames.findIndex((n) => n.serverFrameId === follows) : -1;
      // A KEPT FRAME KEEPS ITS NUMBER TOO, AND EVERYTHING FILED UNDER IT (10 Dec,
      // Roman's iPad: a new project of 135 shots, its first save still going up —
      // the pictures take minutes — a group and a shooting order made meanwhile;
      // closing the order forced a fetch, the server knew no shot yet, and "then
      // everything went crazy"). His log: every kept shot came out with a NEW
      // number (126bb5→136 … adb7d4→270), and the group and the order, put back as
      // unsent work, still spoke the old ones: "shots with no name yet, left out
      // of the orders/groups: 2, 4, 5, 7" — the group showed 0 of 135, the order
      // had lost its shots. The rule of #406 ("a frame keeps the number it already
      // has") was applied to the shots that ARRIVE and not to the ones KEPT. And
      // what hangs on the number — the versions of the three strips, which one is
      // showing, the needs, the notes — is built from the server's answer only, so
      // for a shot the server has not got it was dropped. Both are kept now.
      const localId = f.id;
      const kept = { ...f, id: localId };
      if (at >= 0) newFrames.splice(at + 1, 0, kept); else newFrames.unshift(kept);
      if (f.serverFrameId) serverToLocalFrame.set(f.serverFrameId, localId);
      {
        const pv = prev.stripVersions, pt = prev.stripActiveTab, pc = prev.stripCrossCompare;
        if (verVersions[localId] === undefined && pv?.ver?.[localId] !== undefined) verVersions[localId] = pv.ver[localId];
        if (floorVersions[localId] === undefined && pv?.floor?.[localId] !== undefined) floorVersions[localId] = pv.floor[localId];
        if (refsVersions[localId] === undefined && pv?.refs?.[localId] !== undefined) refsVersions[localId] = pv.refs[localId];
        if (verActiveTab[localId] === undefined && pt?.ver?.[localId] !== undefined) verActiveTab[localId] = pt.ver[localId];
        if (floorActiveTab[localId] === undefined && pt?.floor?.[localId] !== undefined) floorActiveTab[localId] = pt.floor[localId];
        if (refsActiveTab[localId] === undefined && pt?.refs?.[localId] !== undefined) refsActiveTab[localId] = pt.refs[localId];
        if (wantedCC.ver[localId] === undefined && pc?.ver?.[localId] !== undefined) wantedCC.ver[localId] = pc.ver[localId];
        if (wantedCC.floor[localId] === undefined && pc?.floor?.[localId] !== undefined) wantedCC.floor[localId] = pc.floor[localId];
        if (wantedCC.refs[localId] === undefined && pc?.refs?.[localId] !== undefined) wantedCC.refs[localId] = pc.refs[localId];
        if (localFrameNeeds[localId] === undefined && prev.frameNeeds?.[localId] !== undefined) localFrameNeeds[localId] = prev.frameNeeds[localId];
        if (localFrameNotes[localId] === undefined && prev.frameNotes?.[localId] !== undefined) localFrameNotes[localId] = prev.frameNotes[localId];
      }
      trace(`  kept a frame the server has not seen yet: ${f.label || localId}`
        + ` (${f.serverFrameId!.slice(0, 6)})`);
    }
  }

  // Apply structure immediately so the user sees the project right away.
  // Do a FULL reset of all per-frame maps to avoid stale data from the previous project.
  // IMPORTANT: Legacy aliases must reference the SAME objects as stripXxx maps.
  const verCC: Record<number, number> = {};
  const floorCC: Record<number, number> = {};
  const refsCC: Record<number, number> = {};
  // ...and what each card was showing before the pull, where it still exists.
  for (const [k, v] of Object.entries(wantedCC.ver)) if (v !== undefined) verCC[+k] = v;
  for (const [k, v] of Object.entries(wantedCC.floor)) if (v !== undefined) floorCC[+k] = v;
  for (const [k, v] of Object.entries(wantedCC.refs)) if (v !== undefined) refsCC[+k] = v;
  // WHAT THE PERSON DID WHILE WE WERE REBUILDING IS NEWER THAN OUR NOTES (#368).
  //
  // Which version each card is showing was written down when this rebuild
  // STARTED. Between then and now the person can have finished something — and
  // the one that bit was closing the big view, which zooms shut over a fifth of
  // a second and only then puts the card on the version just drawn on. The
  // sequence was: sync starts and notes "showing the main frame" (true at that
  // instant), the close finishes and sets the version, the rebuild lands and
  // faithfully restores the note. The drawing was safe; the card was not.
  //
  // Traced rather than reasoned this time: at the moment of closing the app said
  // "card now shows 0 · maps still the same: yes". The close was innocent.
  //
  // So: anything that changed while we were working is taken as it is now.
  {
    const live = state().stripCrossCompare;
    const seen: string[] = [];
    for (const [sid, was] of viewedBefore) {
      const localId = serverToLocalFrame.get(sid);
      if (localId == null) { seen.push(`${sid.slice(0, 6)}: no local frame`); continue; }
      for (const strip of ['ver', 'floor', 'refs'] as const) {
        const nowOnScreen = live[strip]?.[localId] ?? -1;
        if (strip === 'ver') {
          seen.push(`${sid.slice(0, 6)}→${localId}: noted ${was.cc.ver}, on screen ${nowOnScreen}`);
        }
        if (nowOnScreen !== was.cc[strip] && nowOnScreen >= 0) {
          wantedCC[strip][localId] = nowOnScreen;
        }
      }
    }
    if (seen.length > 0) trace(`    cards, as noted vs as they are: ${seen.join(' | ')}`);
  }

  // SAY WHEN A REBUILD CHANGES WHAT A CARD IS SHOWING (#368).
  //
  // "The drawing disappeared" has meant four different things this week, and
  // every one of them was really a card quietly going back to the main frame.
  // The app never said so, which is why each took a day. Now it does.
  {
    const wentBack: string[] = [];
    for (const [sid, was] of viewedBefore) {
      const localId = serverToLocalFrame.get(sid);
      if (localId == null) continue;
      const now = verCC[localId] ?? -1;
      if (was.cc.ver !== now) wentBack.push(`${sid.slice(0, 6)}: ${was.cc.ver} → ${now}`);
    }
    if (wentBack.length > 0) {
      trace(`    cards moved off what they were showing: ${wentBack.join(', ')}`);
    }
  }

  const verPFS: Record<number, any> = {};
  const floorPFS: Record<number, any> = {};
  const refsPFS: Record<number, any> = {};
  useStore.setState((prev) => ({
    frames: newFrames,
    // Generic maps
    stripVersions: { ver: verVersions, floor: floorVersions, refs: refsVersions },
    stripActiveTab: { ver: verActiveTab, floor: floorActiveTab, refs: refsActiveTab },
    stripCrossCompare: { ver: verCC, floor: floorCC, refs: refsCC },
    stripPrevFrameState: { ver: verPFS, floor: floorPFS, refs: refsPFS },
    // Legacy aliases (SAME objects as above)
    versions: verVersions,
    activeTab: verActiveTab,
    floorVersions,
    floorActiveTab,
    floorCrossCompare: floorCC,
    floorPrevFrameState: floorPFS,
    refsVersions,
    refsActiveTab,
    refsCrossCompare: refsCC,
    refsPrevFrameState: refsPFS,
    // StripDefs & groups from metadata (or defaults)
    ...(restoredStripDefs ? { stripDefs: restoredStripDefs } : {}),
    ...(restoredColumnNames ? { columnNames: restoredColumnNames } : {}),
    groups: restoredGroups,
    // ...and which group you are looking at (#353). It is put back below only
    // if the group still exists after the merge.
    activeGroupId: prevView.activeGroupId,
    nextGroupId: restoredNextGroupId,
    setups: restoredSetups,
    // A SYNC DOES NOT CLOSE THE SETUPS EITHER (#353).
    //
    // Same family as the shooting order: open SETUPS, tag a frame, and the push
    // that follows brings a pull that turned the setup bar off and dropped you
    // back into the grid. Which setup is selected, and whether the setup bar is
    // open, are things the person on the iPad decided a second ago. A sync has
    // nothing to say about either.
    activeSetupId: prevView.activeSetupId,
    setupMode: prevView.setupMode,
    nextSetupId: restoredNextSetupId,
    // The per-frame list is rebuilt, but the PEN keeps its colour — a sync
    // arriving in the background used to put everything back to white in the
    // middle of working (#336).
    drawColor: {},
    // AND IT DOES NOT PUT YOUR PEN DOWN (#354).
    //
    // drawActive is "this card is in drawing mode right now". Clearing it on
    // every pull meant finishing a stroke ended the drawing: the stroke pushes,
    // the pull comes back, and the card drops out of draw mode to the plain
    // grid. Which pen and which width are the same kind of thing — chosen by
    // the person, not by the server.
    drawWidth: prevView.drawWidth,
    drawEraser: prevView.drawEraser,
    drawActive: prevView.drawActive,
    showText: prevView.showText,
    crossCompare: verCC,
    prevFrameState: verPFS,
    nextId,
    // NOR DOES IT CANCEL WHAT YOU ARE IN THE MIDDLE OF (#355). Reorder mode is
    // a thing you switched on a moment ago and are working in.
    reorderFid: prevView.reorderFid,
    verReorderFid: prevView.verReorderFid,
    verReorderStrip: prevView.verReorderStrip,
    verSlideDir: null,
    swipeHighlightFid: null,
    // ...and it does not empty your clipboard (#355). Copy a frame, wait a
    // moment, and there was nothing left to paste.
    stripClipboard: prevView.stripClipboard,
    // ...and it does not forget which card LOAD was pressed on (#533): the
    // file picker may be open right now. The loader finds the card again by
    // its shot id, so a redrawn card is no problem.
    imgTarget: prevView.imgTarget,
    mainImgTarget: prevView.mainImgTarget,
    // WHAT YOU ARE LOOKING AT IS NOT THE PROJECT (#347).
    //
    // These four were being reset on EVERY pull. The view went back to a
    // default, an expanded card collapsed, open text panels shut, and the app
    // forgot fullscreen was open — so a sync landing while you worked threw you
    // out of whatever you had in front of you. Until #342, the default was then
    // turned into 3x2 by the "which view does this project open in" rule, which
    // is why it always looked like a march back to the grid.
    //
    // A sync brings work from the other device. It has no business deciding
    // what is on screen. These stay exactly as the user left them.
    ovExpandedFid: prevView.ovExpandedFid,
    drawingInProgress: false,
    drawSuppressClick: false,
    overviewAction: false,
    fsOverlayActive: prevView.fsOverlayActive,
    currentViewMode: prevView.currentViewMode,
    portraitMode: isPortrait,
    projectType: (trace(`  project kind: ${restoredProjectType} (${kindFrom}; was ${state().projectType})`), restoredProjectType),
    stripTagInfoDismissed: restoredStripTagInfoDismissed,
    needDefinitions: migrateNeedDefinitions(restoredNeedDefinitions ?? freshNeedDefinitions()),
    frameNeeds: localFrameNeeds,
    frameNotes: localFrameNotes,
    sortOrders: localSortOrders,
    nextSortOrderId: restoredNextSortOrderId,
    // WHICH shooting order you are looking at is yours, not the project's
    // (#355). It travelled in the metadata, so the other device could change
    // what was on your screen. It is only taken from the cloud if this device
    // has no opinion, or if the order it was showing is gone.
    activeSortOrderId: (prevView.activeSortOrderId
      && localSortOrders.some((o: { id: string }) => o.id === prevView.activeSortOrderId))
      ? prevView.activeSortOrderId
      : restoredActiveSortOrderId,
    storyFlowBreaks: restoredStoryFlowBreaks,
    camAspectRatio: restoredCamAspectRatio,
    exportMeta: restoredExportMeta ?? createDefaultExportMeta(),
    // A SYNC DOES NOT CLOSE THE SHOOTING ORDER (#352). This turned the sort
    // view off on every pull, which is the other half of "I go to shooting
    // order and it jumps back to 3x2".
    sortMode: prevView.sortMode,
    // ...AND NOR DOES IT FORGET WHICH ONE (#357). #352 kept the sort view on but
    // still cleared WHICH order was open, which leaves the same hole: the order
    // closes and 3x2 is what is underneath.
    //
    // Kept without asking whether the order still exists, because at this exact
    // moment the question cannot be answered: the shooting orders arrive as
    // per-item settings, which are applied BELOW this. Checking here found the
    // list before it was filled and threw the order away every time — my first
    // attempt at this did exactly that and the test caught it.
    //
    // If the order really is gone, the redraw that follows the rebuild closes it
    // properly: renderSortEditView already does that when it cannot find one.
    sortEditingId: prevView.sortEditingId,
    renderTick: prev.renderTick + 1,
  }));

  // SAY WHAT ARRIVED (#365).
  //
  // The app narrates frames in detail and settings barely at all, so a setup
  // going missing between two devices left nothing in the log to read: no way to
  // tell "it never came" from "it came and was thrown away". Both are faults,
  // but they are different faults.
  if (tree.settings && tree.settings.length > 0) {
    trace(`    settings arrived: ${tree.settings.length} item(s) — `
      + tree.settings.map((it) => `${it.kind}/${String(it.item_id).slice(0, 12)}`
        + (it.deleted_at ? ' (deleted)' : '')).join(', '));
  } else {
    trace('    settings arrived: none');
  }

  // The settings the server holds per item override what came out of the
  // metadata blob above. Items the server has never heard of are left alone,
  // so a project whose settings only exist in metadata is untouched.
  applySettingsToStore(tree.settings);
  // ...and then put back anything this device changed and has not sent, which
  // the metadata blob above overwrote before the per-item merge ever ran (#323).
  keepMyUnsentSettings(mySettingsBefore, tree.settings);
  adoptSettingsFromServer(tree.settings, tree.project.id);
  // A project the server holds no settings for has nothing to adopt, so take
  // the first look now with the project's creation time (#263, #264). Without
  // it the next change would be swallowed into a first look and never travel.
  if (!tree.settings || tree.settings.length === 0) {
    seedSettings(tree.project.id, tree.project.created_at);
  }

  // What arrived is not what this device changed (#265): record every frame and
  // version taken from the cloud with the time the OTHER device changed it, so
  // this device does not claim the newest edit of work it was merely handed.
  {
    // A row whose content_changed_at is null carries no honest answer to "when
    // was this changed" — nobody ever recorded one. Falling back to updated_at
    // invented one, and the invented time was the moment the row reached the
    // SERVER, which is always recent. This device would then believe it held
    // the newest edit of work it had merely been handed, and would beat a
    // genuine older edit coming from the other side. Same mistake as #310 and
    // #311; here it is simply left unknown, because it is (#313).
    const receivedTimes = new Map<string, number>();
    for (const sf of tree.frames) {
      if (keepLocalFrameIds?.has(sf.id)) continue;      // kept ours — our own stamp stands
      if (sf.content_changed_at == null) continue;      // not known — do not invent it
      receivedTimes.set(`f/${sf.id}`, sf.content_changed_at);
    }
    for (const sv of tree.versions) {
      if (keptMineVersionIds.has(sv.id)) continue;      // kept ours — our own stamp stands (#518)
      if (sv.content_changed_at == null) continue;
      receivedTimes.set(`v/${sv.id}`, sv.content_changed_at);
    }
    // UNDER THIS PROJECT'S NAME (#518, run 277). Left as "whatever project the
    // memory had", opening another project stamped its shots under the OLD
    // project's name; the first stamp under the new one — the autosave, or the
    // first edit — then wiped the memory as a first look and dated everything
    // zero, that edit included. It went up as the oldest thing there is, was
    // refused, and the fetch put the old value back. Whether it bit depended
    // on whether the autosave or the edit came first.
    stampChangedContent(tree.project?.id ?? undefined, receivedTimes);
  }

  // Drawn here so the shots are on the screen while their pictures come. A
  // fetch that has no picture to wait for draws once itself, a moment later.
  const picturesToWaitFor = [...mainImageTasks, ...versionImageTasks].some((t) => !_gonePictures.has(t.r2Key));
  // (pictures that follow in the background are not waited for: the caller draws at once)
  if (!theCallerDraws || (picturesToWaitFor && !background)) (window as any).__fh_renderAll?.();

  // The pictures: see bringThePictures, below.
  await bringThePictures(mainImageTasks, versionImageTasks, background, onImageProgress, theCallerDraws && !background);
}

// PICTURES THE LIBRARY DELETED ARE REMEMBERED AS GONE (13 Nov, Roman: "comes a
// little bar that shows 8 of 13 loading. And it comes always"). The server
// still names them in the project; their files are gone. Every start asked for
// the thirteen of WF 7 again, counted them on the bar, and was told "gone"
// thirteen times. Asked once, a name is kept on this device; after that the
// card is told at once, with no asking, no bar and no line in the log.
const GONE_KEY = 'fh_gone_pictures';
const _gonePictures: Set<string> = (() => {
  try { return new Set<string>(JSON.parse(localStorage.getItem(GONE_KEY) ?? '[]') as string[]); } catch { return new Set<string>(); }
})();
function rememberGone(r2Key: string): void {
  if (_gonePictures.has(r2Key)) return;
  _gonePictures.add(r2Key);
  try { localStorage.setItem(GONE_KEY, JSON.stringify([..._gonePictures].slice(-3000))); } catch { /* remembered for this session */ }
}

type MainPictureTask = { localId: number; r2Key: string };
type VersionPictureTask = { strip: string; localId: number; versionIdx: number; r2Key: string };

/**
 * THE PICTURES OF THE OPEN PROJECT, FETCHED AND PUT ON THEIR CARDS.
 * `background` (lazy loading, 13 Nov): returns at once; previews stand in, the
 * bar counts, no picture is given up. Otherwise it returns when all are in.
 */
/**
 * PICTURES THE OPEN PROJECT NAMES BUT DOES NOT HOLD (13 Nov). The app was
 * closed while a project's pictures were still coming: it starts again in
 * that project, from this device's save, with those cards still waiting. They
 * are fetched now, in the background, like the rest were. (A fetch from the
 * server does this too, but only when the server has something new.)
 */
export function bringMissingPictures(why: string): void {
  if (!isLoggedIn() || !getCurrentProject().projectId || isProjectSwitchInFlight() || isStandingIn()) return;
  if (picturesArriving()) return;                      // already coming
  const s = state();
  const mains: MainPictureTask[] = [];
  const vers: VersionPictureTask[] = [];
  for (const f of s.frames) if (f.r2Key && !f.src && !f.pictureDeleted) mains.push({ localId: f.id, r2Key: f.r2Key });
  for (const strip of Object.keys(s.stripVersions)) {
    const byFrame = s.stripVersions[strip] ?? {};
    for (const fid of Object.keys(byFrame)) {
      (byFrame[+fid] ?? []).forEach((v, i) => { if (v.r2Key && !v.bgImage && !v.pictureDeleted) vers.push({ strip, localId: +fid, versionIdx: i, r2Key: v.r2Key }); });
    }
  }
  if (mains.length + vers.length === 0) return;
  const really = [...mains, ...vers].filter((t) => !_gonePictures.has(t.r2Key)).length;
  if (really > 0) trace(`${really} picture(s) of the open project are not on this device yet (${why}) — fetching them in the background`);
  void bringThePictures(mains, vers, true);
}

async function bringThePictures(
  mainImageTasks: MainPictureTask[],
  versionImageTasks: VersionPictureTask[],
  background: boolean,
  onImageProgress?: (loaded: number, total: number) => void,
  theCallerDraws = false,
): Promise<void> {
  // Now fetch images from R2 in parallel and patch them into the store.
  // …INTO THE PROJECT THEY WERE FETCHED FOR, AND NO OTHER (12 Nov). The pictures
  // arrive over many seconds and are put on their shots by the shot's number on
  // this device — and another project's shots have the same numbers. If
  // another project has come on the screen meanwhile, a picture that arrives
  // late is dropped here; that project fetches its own.
  const picturesFor = openProjectToken();
  const anotherProjectIsOnScreen = (): boolean => openProjectToken() !== picturesFor;
  const token = getToken();
  if (!token) return;

  const expectedImageCount = mainImageTasks.length + versionImageTasks.length;
  let fetchedImageCount = 0;
  // (known to be gone before this began: not asked for, not counted, not said)
  const knownGone = new Set([...mainImageTasks, ...versionImageTasks].map((t) => t.r2Key).filter((k) => _gonePictures.has(k)));
  const comingCount = expectedImageCount - knownGone.size;
  // (what is told to whoever shows progress: only pictures really fetched — the
  // thirteen known to be gone flashed a "Loading image 13 of 13" bar at every start)
  let reallyFetched = 0;
  // (pictures that really ARRIVED — an answer "gone" is not one: its card is told by itself)
  let landed = 0;
  const progressFor = (r2Key: string): void => {
    if (knownGone.has(r2Key)) return;
    reallyFetched++;
    onImageProgress?.(reallyFetched, comingCount);
  };

  // A picture that arrives after the person is in is put on its card as the
  // app's own doing, not as the person's work (it must not mark the project
  // as changed) — and only if the card still wants THAT picture: a photo taken
  // on the card meanwhile is not covered by the old one arriving late.
  const asTheApp = (fn: () => void): void => {
    if (!background || isSystemAction()) { fn(); return; }
    beginSystemAction();
    try { fn(); } finally { endSystemAction(); }
  };
  const bringPictures = async (): Promise<void> => {
  if (background) {
    const here = countCurrentImages();
    beginArriving(picturesFor, here + comingCount, here);
    if (comingCount > 0) trace(`  in: ${state().frames.length} shot(s) on the screen — ${comingCount} picture(s) follow in the background`);
    // (a preview only for a picture that is really still on its way: one this
    // device holds from a moment ago arrives at once and needs none — Roman's
    // iPad, 13 Nov: 268 previews fetched AFTER all 281 pictures were in, a
    // redraw of every card for each, and the page stood still for 15 seconds)
    const fidOfKey = new Map<string, number>();
    for (const t of [...mainImageTasks, ...versionImageTasks]) fidOfKey.set(t.r2Key, t.localId);
    void standInsFirst([...fidOfKey.keys()].filter((k) => !r2ImageCache.has(k) && !knownGone.has(k)), token,
      () => anotherProjectIsOnScreen() || !arrivingFor(picturesFor), (k) => redrawSoon(fidOfKey.get(k)));
  }

  // Helper: fetch with up to 3 retries (exponential backoff: 2s, 4s, 8s)
  async function fetchWithRetry(r2Key: string, retries = 3): Promise<string> {
    if (knownGone.has(r2Key)) throw new PictureGone(r2Key);   // asked before: the file is gone
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await fetchImageFromR2(r2Key, token!);
      } catch (e) {
        if (e instanceof PictureGone) { rememberGone(r2Key); throw e; }   // no point asking again
        // IN THE BACKGROUND A PICTURE IS NEVER GIVEN UP (13 Nov): the bar stays
        // and says how many are here; with the line back, it goes on. Only
        // another project on the screen ends it.
        if (background) {
          if (anotherProjectIsOnScreen() || !getToken()) throw e;
          attempt = Math.min(attempt, retries - 1);
          if (navigator.onLine === false) {
            await new Promise<void>((go) => {
              const again = (): void => { window.removeEventListener('online', again); window.clearTimeout(t); go(); };
              const t = window.setTimeout(again, 30_000);
              window.addEventListener('online', again);
            });
          } else {
            await new Promise((r) => setTimeout(r, 5_000));
          }
          if (anotherProjectIsOnScreen()) throw e;
          continue;
        }
        if (attempt === retries) throw e;
        await new Promise((r) => setTimeout(r, 2000 * Math.pow(2, attempt)));
      }
    }
    throw new Error('unreachable');
  }

  // ONE REDRAW A SECOND WHILE THE PICTURES ARRIVE, NOT ONE PER PICTURE (12 Nov,
  // Roman: "while the storage message shows you cannot properly click
  // elsewhere … the app behind it is figuring out what to do"; and slower after
  // deleting in the LIBRARY). Every arriving picture redrew all the cards: his
  // logs show 13 to 46 redraws of 26 shots in a row, 0.1–0.3 s each — the page
  // did nothing else and taps were swallowed. The pictures still go into the
  // project the moment they arrive; the cards are drawn at most once a second,
  // and once more at the end.
  // (A picture that comes alone is on its card at once: the first redraw waits
  // only 150 ms; it is the ones after it that keep a second's distance.)
  let redrawTimer: number | null = null;
  let lastRedraw = 0;
  // IN THE BACKGROUND ONLY THE CARD THAT GOT A PICTURE IS DRAWN AGAIN (13 Nov,
  // Roman's iPad: "I just opened WF 7 and then nothing worked"). One redraw of
  // all 26 shots took 650 ms there, once a second, for as long as pictures
  // came — the page had a third of its time left for the person. A card is
  // 25 ms. Cards in a view this does not know (the list views) are drawn with
  // everything else, at most every four seconds, and once more at the end.
  const cardsToPaint = new Set<number>();
  let paintTimer: number | null = null;
  let lastFull = Date.now();
  const paintCards = (): void => {
    paintTimer = null;
    if (anotherProjectIsOnScreen()) { cardsToPaint.clear(); return; }
    if (state().drawingInProgress || handIsBusy()) { paintTimer = window.setTimeout(paintCards, 500); return; }   // not under a stroke
    const w = window as unknown as {
      __fh_renderGrid3x2Card?: (el: HTMLElement, fid: number) => void;
      __fh_renderMainFrame?: (el: HTMLElement, fid: number) => void;
      __fh_renderVersionFrame?: (el: HTMLElement, fid: number, strip: string) => void;
      __fh_renderAll?: () => void;
    };
    let unknown = false;
    for (const fid of cardsToPaint) {
      let found = false;
      document.querySelectorAll<HTMLElement>(`#overviewScroll .grid3x2-card-wrap[data-g3fid="${fid}"]`).forEach((el) => { found = true; w.__fh_renderGrid3x2Card?.(el, fid); });
      // (the VERSIONS row too — 10 Dec: the shot's strip cards are in the page there, unseen; drawing them counted as done and the row stayed as it was)
      document.querySelectorAll<HTMLElement>(`#overviewScroll .overview-row[data-ofid="${fid}"]`).forEach((el) => {
        found = true;
        const draw = (window as unknown as Record<string, ((el: HTMLElement, fid: number) => void) | undefined>)[el.classList.contains('g4-row') ? '__fh_renderGrid4Row' : '__fh_renderOverviewRow'];
        draw?.(el, fid);
      });
      document.querySelectorAll<HTMLElement>(`.frame-card[data-mfid="${fid}"]`).forEach((el) => { found = true; w.__fh_renderMainFrame?.(el, fid); });
      document.querySelectorAll<HTMLElement>(`.frame-card[data-vfid="${fid}"]`).forEach((el) => { found = true; if (el.dataset.strip) w.__fh_renderVersionFrame?.(el, fid, el.dataset.strip); });
      if (!found) unknown = true;
    }
    cardsToPaint.clear();
    if (unknown && Date.now() - lastFull > 4_000) { lastFull = Date.now(); w.__fh_renderAll?.(); }
  };
  const redrawSoon = (fid?: number): void => {
    // (for EVERY fetch of pictures, not only an opening — 13 Nov 17:09, Roman's
    // iPad: "the app was not responsive for a while": the fetch at the start
    // drew all 26 shots again four times in three seconds, 650 ms each)
    if (fid !== undefined) {
      cardsToPaint.add(fid);
      if (paintTimer === null) paintTimer = window.setTimeout(paintCards, 250);
      return;
    }
    if (redrawTimer !== null) return;
    const wait = Math.max(150, 1000 - (Date.now() - lastRedraw));
    redrawTimer = window.setTimeout(() => { redrawTimer = null; lastRedraw = Date.now(); (window as any).__fh_renderAll?.(); }, wait);
  };
  // A PICTURE THE LIBRARY DELETED IS NOT THE PERSON'S WORK (13 Nov). The card
  // is told so when its picture turns out to be gone — and in the background
  // that happens after the project was noted as "matching the server", so the
  // five shots it touched in WF 7 went up again at every opening, came back as
  // "changed elsewhere", and the whole project was fetched a second time. A
  // shot that matched the server before the card was told still matches after.
  const toldWithoutMakingItWork = (fid: number, tell: () => void): void => {
    if (!background) { tell(); return; }
    const before = useStore.getState();
    const i = before.frames.findIndex((f) => f.id === fid);
    const sid = i >= 0 ? before.frames[i].serverFrameId : undefined;
    const matched = !!sid && _lastPushedFingerprints.get(sid) === frameFingerprint(before.frames[i], i, before);
    tell();
    if (!matched) return;
    const after = useStore.getState();
    const j = after.frames.findIndex((f) => f.id === fid);
    if (j >= 0) _lastPushedFingerprints.set(sid!, frameFingerprint(after.frames[j], j, after));
  };
  // EIGHT AT A TIME (12 Nov). All of a project's pictures used to be asked for
  // at once — 251 for Roman's WF 7 — and arrived in one burst, each unpacked
  // into memory at the same moment. Eight at a time is as fast over one line
  // and never holds more than eight half-read pictures.
  let running = 0;
  const waiting: Array<() => void> = [];
  const oneOfEight = async <T,>(job: () => Promise<T>): Promise<T> => {
    if (running >= 8) await new Promise<void>((go) => waiting.push(go));
    running++;
    try { return await job(); } finally { running--; waiting.shift()?.(); }
  };

  const failedTasks: string[] = [];  // descriptions of what failed
  const allFetches: Promise<void>[] = [];

  for (const task of mainImageTasks) {
    allFetches.push(
      oneOfEight(() => fetchWithRetry(task.r2Key))
        .then((dataUrl) => {
          if (anotherProjectIsOnScreen()) return;
          const s = useStore.getState();
          const idx = s.frames.findIndex((f) => f.id === task.localId);
          if (idx === -1) return;
          if (background && s.frames[idx].r2Key !== task.r2Key) { fetchedImageCount++; return; }   // the card has another picture now
          const updated = [...s.frames];
          updated[idx] = { ...updated[idx], src: dataUrl };
          asTheApp(() => useStore.setState((prev) => ({ frames: updated, renderTick: prev.renderTick + 1 })));
          dropStandIn(task.r2Key);
          redrawSoon(task.localId);
          fetchedImageCount++;
          landed++;
          progressFor(task.r2Key);
        })
        .catch((e) => {
          if (anotherProjectIsOnScreen()) return;
          if (e instanceof PictureGone) {
            const st = useStore.getState();
            const idx = st.frames.findIndex((f) => f.id === task.localId);
            if (idx !== -1) {
              const updated = [...st.frames];
              if (!background || st.frames[idx].r2Key === task.r2Key) {
                updated[idx] = { ...updated[idx], src: '', r2Key: undefined, pictureDeleted: true };
                toldWithoutMakingItWork(task.localId, () => asTheApp(() => useStore.setState((prev) => ({ frames: updated, renderTick: prev.renderTick + 1 }))));
                redrawSoon(task.localId);
              }
            }
            if (!knownGone.has(task.r2Key)) trace(`  picture deleted in the library (server has no file): shot ${st.frames[idx]?.label ?? task.localId} main — the card says so`);
            fetchedImageCount++;
              progressFor(task.r2Key);
            return;
          }
          console.warn('[sync] failed to fetch main image after retries', task.r2Key, e);
          const frame = useStore.getState().frames.find((f) => f.id === task.localId);
          failedTasks.push(`Frame "${frame?.label || task.localId}" main image`);
          fetchedImageCount++;
          progressFor(task.r2Key);
        })
        .finally(() => { if (background) { if (!knownGone.has(task.r2Key)) oneArrived(picturesFor); dropStandIn(task.r2Key); } }),
    );
  }

  // TWO VERSIONS MAY CARRY ONE FILE (full run 832, test 60 red, 19 Nov: three
  // pictures loaded at once, two of them the same picture — since that day the
  // same picture goes up once, and both versions name the one file. On the other
  // device both arrivals looked for "the version with this name", both found the
  // FIRST, and the second version stayed empty for good.) The version this
  // arrival was meant for, if it still carries the name; else one with the name
  // that has no picture yet; else the first with it; -1 when none has it.
  const versionForThisArrival = (vers: Version[] | undefined, key: string, meantFor: number): number => {
    const named = (vers ?? []).map((v, i) => ({ v, i })).filter((x) => x.v.r2Key === key);
    return (named.find((x) => x.i === meantFor) ?? named.find((x) => !x.v.bgImage) ?? named[0])?.i ?? -1;
  };
  for (const task of versionImageTasks) {
    allFetches.push(
      oneOfEight(() => fetchWithRetry(task.r2Key))
        .then((dataUrl) => {
          if (anotherProjectIsOnScreen()) return;
          const s = useStore.getState();
          // Use the generic stripVersions map — works for any strip, present or future
          const versMap = s.stripVersions[task.strip];
          if (!versMap) return;
          const vers = versMap[task.localId];
          // (in the background the person may have added, moved or removed
          // versions meanwhile: the picture goes to the version that carries
          // its name, wherever it stands now — or nowhere)
          const at = background ? versionForThisArrival(vers, task.r2Key, task.versionIdx) : task.versionIdx;
          if (background && at < 0) { fetchedImageCount++; return; }
          if (!vers || !vers[at]) return;
          const updatedVers = [...vers];
          updatedVers[at] = { ...updatedVers[at], bgImage: dataUrl };
          // Legacy alias keys for the three built-in strips (they point to the same
          // objects at init, but setState merges shallowly so we update both)
          const legacyKey = task.strip === 'ver' ? 'versions'
            : task.strip === 'floor' ? 'floorVersions'
            : task.strip === 'refs' ? 'refsVersions'
            : null;
          const legacyUpdate = legacyKey
            ? { [legacyKey]: { ...(s[legacyKey] as Record<number, Version[]>), [task.localId]: updatedVers } }
            : {};
          asTheApp(() => useStore.setState((prev) => ({
            ...legacyUpdate,
            stripVersions: {
              ...prev.stripVersions,
              [task.strip]: { ...prev.stripVersions[task.strip], [task.localId]: updatedVers },
            },
            renderTick: prev.renderTick + 1,
          })));
          dropStandIn(task.r2Key);
          redrawSoon(task.localId);
          fetchedImageCount++;
          landed++;
          progressFor(task.r2Key);
        })
        .catch((e) => {
          if (anotherProjectIsOnScreen()) return;
          if (e instanceof PictureGone) {
            const st = useStore.getState();
            const vers = st.stripVersions[task.strip]?.[task.localId];
            const at = background ? versionForThisArrival(vers, task.r2Key, task.versionIdx) : task.versionIdx;
            if (vers && vers[at]) {
              const updatedVers = [...vers];
              updatedVers[at] = { ...updatedVers[at], bgImage: null, r2Key: undefined, pictureDeleted: true };
              toldWithoutMakingItWork(task.localId, () => asTheApp(() => useStore.setState((prev) => ({
                stripVersions: { ...prev.stripVersions, [task.strip]: { ...prev.stripVersions[task.strip], [task.localId]: updatedVers } },
                renderTick: prev.renderTick + 1,
              }))));
              redrawSoon(task.localId);
            }
            if (!knownGone.has(task.r2Key)) trace(`  picture deleted in the library (server has no file): ${task.strip} v${task.versionIdx + 1} — the card says so`);
            fetchedImageCount++;
              progressFor(task.r2Key);
            return;
          }
          console.warn('[sync] failed to fetch version image after retries', task.strip, task.r2Key, e);
          const frame = useStore.getState().frames.find((f) => f.id === task.localId);
          failedTasks.push(`Frame "${frame?.label || task.localId}" ${task.strip} v${task.versionIdx + 1}`);
          fetchedImageCount++;
          progressFor(task.r2Key);
        })
        .finally(() => { if (background) { if (!knownGone.has(task.r2Key)) oneArrived(picturesFor); dropStandIn(task.r2Key); } }),
    );
  }

  // Wait for all images to load before returning (caller can show a toast).
  await Promise.all(allFetches);
  if (redrawTimer !== null) { window.clearTimeout(redrawTimer); redrawTimer = null; }
  // the last word: every picture is on its card — when one really came (13 Nov:
  // with nothing fetched this drew all 26 shots of WF 7 again for nothing, 650 ms)
  // …and when one really LANDED (16 Nov, Roman's iPad 12:36:49: five pictures asked for, all five
  // "deleted in the library" — and all 28 shots drawn again for it, 849 ms)
  if (landed > 0 && !theCallerDraws && !anotherProjectIsOnScreen()) { (window as any).__fh_renderWhy = 'pictures: all in'; (window as any).__fh_renderAll?.(); }

  if (background && anotherProjectIsOnScreen()) { endArriving(picturesFor); return; }
  // Always update count baselines — pushes preserve r2Keys for any
  // images we didn't download, so server data is never lost.
  _lastKnownImageCount = countCurrentImages();
  _lastKnownFrameCount = state().frames.length;
  setPullIncomplete(failedTasks.length > 0);

  if (failedTasks.length > 0) {
    console.error('[sync] Failed image loads:', failedTasks);
  }
  if (background) {
    endArriving(picturesFor);
    if (comingCount > 0) sayAppMemory('with every picture in');
    if (comingCount > 0) trace(`  every picture of the project is on this device (${comingCount - failedTasks.length} of ${comingCount}${failedTasks.length ? ` — ${failedTasks.length} did not come` : ''}${knownGone.size ? ` · ${knownGone.size} deleted in the library` : ''})`);
    // (what loadCloudProject did after its wait, when it still waited)
    if (isPullIncomplete()) showIncompleteLoadOverlay(); else hideIncompleteLoadOverlay();
  }
  };
  if (background) {
    _lastKnownFrameCount = state().frames.length;
    setPullIncomplete(false);
    void bringPictures().catch((e) => { console.error('[open] pictures in the background', e); endArriving(picturesFor); });
    return;
  }
  await bringPictures();
}

function parseStrokes(json: string | undefined): Stroke[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

function parseScribbles(json: string | undefined): Stroke[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

function parseTableData(json: string): { headers: string[]; rows: string[][] } | null {
  try {
    const v = JSON.parse(json);
    if (v && Array.isArray(v.headers) && Array.isArray(v.rows)) return v;
    return null;
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Public flow entry points (wired to menu buttons in init.ts)
// ---------------------------------------------------------------------------

export async function flowSaveProject(): Promise<void> {
  await saveNow({ pressed: true });
}

export async function flowLoadProject(): Promise<void> {
  await openProjectList();
}

export async function flowRestoreProject(): Promise<void> {
  if (!isLoggedIn()) {
    showToast('Sign in to restore a project.');
    return;
  }
  const cp = getCurrentProject();
  if (!cp.projectId) {
    showToast('Save the project first before restoring.');
    return;
  }
  await openRestoreModal(cp.projectId);
}

// ---------------------------------------------------------------------------
// Restore Project modal — shows available snapshots grouped by time buckets
// ---------------------------------------------------------------------------

function escapeHtml(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function openRestoreModal(projectId: string): Promise<void> {
  // Fetch available snapshots from the server
  let snapshots: Array<{ id: string; created_at: number; reason?: string; continued_at?: number | null; label?: string | null }>;
  let currentSnapshotId: string | null = null;
  // Capture where the user is right now, so it is in the list as "you are here"
  // and they can always come back to it after experimenting.
  try {
    await api.post(`/projects/${encodeURIComponent(projectId)}/snapshots`, undefined, getToken());
  } catch { /* listing still works without it */ }
  try {
    const res = await api.get<{
      snapshots: Array<{ id: string; created_at: number; reason?: string; continued_at?: number | null; label?: string | null }>;
      currentSnapshotId?: string | null;
    }>(
      `/projects/${encodeURIComponent(projectId)}/snapshots`,
      getToken(),
    );
    snapshots = res.snapshots;
    currentSnapshotId = res.currentSnapshotId ?? null;
  } catch {
    showToast('Could not load restore points.');
    return;
  }

  if (snapshots.length === 0) {
    showToast('No restore points available yet — they are created automatically every 10 minutes.');
    return;
  }

  const now = Date.now();

  // Offline copies of THIS project sitting on the device.
  const localCopies = (await listPending())
    .filter((r) => isArchived(r) && r.projectId === projectId)
    .sort((a, b) => b.savedAt - a.savedAt);   // most recent first

  // One plain list of the actual restore points, oldest at the top, each with
  // the time it was taken. No fuzzy slots: every point stays reachable, which
  // is what makes experimenting with restores safe.
  // The newest point is the one just taken — that is where the user stands.
  const newestId = snapshots.length
    ? [...snapshots].sort((a, b) => b.created_at - a.created_at)[0].id
    : null;

  // Several restores in a row leave several "left off" points. Keep the three
  // most recent so the list stays readable; older ones are still on the server.
  const keepLeftOff = new Set(
    snapshots
      .filter((sn) => sn.reason === 'pre_restore')
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, 3)
      .map((sn) => sn.id),
  );

  // Where the user actually stands: the point they restored to, or — if they
  // have not restored, or have edited since — the most recent point.
  const hereId = currentSnapshotId && snapshots.some((sn) => sn.id === currentSnapshotId)
    ? currentSnapshotId
    : newestId;

  // Every point at its time, "left off" ones included (#523) — they are
  // ordinary points now and move down the list like the rest.
  void keepLeftOff;
  const matched = [...snapshots]
    .sort((a, b) => b.created_at - a.created_at)   // most recent first
    .map((sn) => ({
      snapshot: sn,
      clockTime: formatClockTime(sn.created_at),
      timeAgo: formatTimeAgo(now - sn.created_at),
      isLeftOff: sn.reason === 'pre_restore' && sn.id !== hereId,
      isCurrent: sn.id === hereId,
      isSaved: sn.reason === 'saved',
      label: sn.label ?? null,
      continuedAt: sn.continued_at ? formatClockTime(sn.continued_at) : null,
    }));

  if (matched.length === 0) {
    showToast('No restore points available yet — they are created automatically every 10 minutes.');
    return;
  }

  // Build and show the modal
  return new Promise<void>((resolve) => {
    const overlay = document.createElement('div');
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:999998;background:rgba(0,0,0,0.7);' +
      'display:flex;align-items:center;justify-content:center;' +
      'font-family:-apple-system,BlinkMacSystemFont,sans-serif;';

    const modal = document.createElement('div');
    modal.style.cssText =
      'background:#1a1a1a;border-radius:12px;padding:24px;max-width:360px;width:90%;' +
      'color:#fff;text-align:center;max-height:80vh;overflow-y:auto;';

    const title = document.createElement('div');
    title.textContent = 'Restore Project';
    title.style.cssText = 'font-size:18px;font-weight:600;margin-bottom:16px;';
    modal.appendChild(title);

    const subtitle = document.createElement('div');
    subtitle.textContent = 'Choose a restore point:';
    subtitle.style.cssText = 'font-size:13px;color:#aaa;margin-bottom:16px;';
    modal.appendChild(subtitle);

    // SAVE RESTORE POINT (#523/#524) — directly under the first row, which is
    // NOW (the newest point; the server makes no second one for the same
    // moment), set off to the right so it reads as a different thing from the
    // rows: it makes a point of the project as it is this moment, with a
    // name, kept for ever until deleted. Roman: "just below the open project"
    // — never under an older row, wherever "you are here" happens to be.
    const appendSaveRow = (): void => {
      const saveRow = document.createElement('div');
      saveRow.style.cssText = 'text-align:right;margin:-2px 0 12px;';
      const save = document.createElement('button');
      save.textContent = 'SAVE RESTORE POINT';
      save.style.cssText =
        'padding:8px 14px;background:transparent;border:1px solid #e8c547;border-radius:8px;' +
        'color:#e8c547;font-size:12px;letter-spacing:.04em;cursor:pointer;';
      save.addEventListener('click', async () => {
        overlay.style.display = 'none';
        const name = await showLabelEdit('');
        if (name === null) { overlay.style.display = 'flex'; return; }
        try {
          // NOW means what is on screen — anything unsent goes up first.
          try { await flushSyncNow(); } catch { /* the server's copy is what gets saved */ }
          await saveRestorePoint(projectId, name);
          showToast(name ? `Restore point "${name}" saved.` : 'Restore point saved.');
        } catch { showToast('Could not save the restore point.'); }
        overlay.remove();
        resolve();
        void openRestoreModal(projectId);     // the list again, with the new row in it
      });
      saveRow.appendChild(save);
      modal.appendChild(saveRow);
    };

    for (const m of matched) {
      const btn = document.createElement('button');
      btn.style.cssText =
        'display:block;width:100%;padding:12px 16px;margin-bottom:8px;' +
        `background:${m.isCurrent ? '#3a2a2b' : '#2a2a2a'};` +
        `border:1px solid ${m.isCurrent ? '#d52632' : '#444'};border-radius:8px;` +
        'color:#fff;font-size:14px;cursor:pointer;text-align:left;' +
        'transition:background 0.15s;';
      const savedTag = m.isSaved
        ? `<span style="color:#e8c547;margin-left:8px;font-size:11px;">${m.label ? escapeHtml(m.label) + ' · ' : ''}saved</span>` : '';
      const tag = m.isCurrent
        ? '<span style="color:#d52632;margin-left:8px;font-size:11px;">you are here</span>' + savedTag
        : m.isSaved
          ? savedTag
          : m.continuedAt
            ? `<span style="color:#888;margin-left:8px;font-size:11px;">continued at ${m.continuedAt}</span>`
            : m.isLeftOff
              ? `<span style="color:#d52632;margin-left:8px;font-size:11px;">left off at ${m.clockTime}</span>`
              : '';
      btn.innerHTML = `<span style="color:#fff;">${m.clockTime}</span>${tag}` +
        `<span style="float:right;color:#888;font-size:12px;">${m.timeAgo}</span>`;
      if (m.isSaved) btn.style.borderColor = '#7a6a2a';
      btn.addEventListener('mouseenter', () => { btn.style.background = m.isCurrent ? '#4a3233' : '#333'; });
      btn.addEventListener('mouseleave', () => { btn.style.background = m.isCurrent ? '#3a2a2b' : '#2a2a2a'; });
      btn.addEventListener('click', async () => {
        overlay.style.display = 'none';
        const ok = await showConfirm(
          `Restore project to ${m.clockTime}?\n\nWhere you are now will be saved as a restore point first.`,
        );
        if (!ok) { overlay.style.display = 'flex'; return; }
        overlay.remove();
        await performRestore(projectId, m.snapshot.id);
        resolve();
      });
      if (m.isSaved) {
        // A point saved by the user is deleted only by the user (#523): a small
        // ✕ on its row, with a question.
        const row = document.createElement('div');
        row.style.cssText = 'position:relative;';
        const x = document.createElement('button');
        x.textContent = '✕';
        x.title = 'Delete this saved restore point';
        x.style.cssText = 'position:absolute;right:8px;top:6px;background:transparent;border:none;' +
          'color:#777;font-size:12px;cursor:pointer;padding:4px 6px;';
        x.addEventListener('click', async (e) => {
          e.stopPropagation();
          overlay.style.display = 'none';
          const ok = await showConfirm(`Delete the saved restore point "${m.label || m.clockTime}"?`);
          overlay.style.display = 'flex';
          if (!ok) return;
          try {
            await deleteRestorePoint(projectId, m.snapshot.id);
            row.remove();
            showToast('Saved restore point deleted.');
          } catch { showToast('Could not delete it.'); }
        });
        btn.querySelector('span:last-child')!.setAttribute('style', 'float:right;color:#888;font-size:12px;margin-right:22px;');
        row.appendChild(btn);
        row.appendChild(x);
        modal.appendChild(row);
      } else {
        modal.appendChild(btn);
      }
      if (m === matched[0]) appendSaveRow();
    }

    // Offline copies held on this device for this project. Italic and grey —
    // they come from the device, not the cloud, and are kept 24 hours.
    for (const rec of localCopies) {
      const btn = document.createElement('button');
      btn.style.cssText =
        'display:block;width:100%;padding:12px 16px;margin-bottom:8px;' +
        'background:#232323;border:1px solid #3a3a3a;border-radius:8px;' +
        'color:#888;font-size:14px;font-style:italic;cursor:pointer;text-align:left;';
      btn.innerHTML = `<span>${formatClockTime(rec.savedAt)}</span>` +
        `<span style="margin-left:8px;font-size:11px;">offline copy on this device</span>`;
      btn.addEventListener('click', async () => {
        overlay.style.display = 'none';
        const ok = await showConfirm(
          `Open the offline copy from ${formatClockTime(rec.savedAt)}?\n\n` +
          `It replaces what is currently open. The cloud version is updated ` +
          `only when this is saved.`,
        );
        if (!ok) { overlay.style.display = 'flex'; return; }
        overlay.remove();
        const whole = await getPending(rec.key);   // read only now, only this one (12 Nov)
        if (!whole?.snapshot || !whole.snapshot.frames || whole.snapshot.frames.length === 0) {
          showToast('That copy is empty — nothing to open.');
          resolve();
          return;
        }
        beginSystemAction();
        try {
          applySnapshotToStore(whole.snapshot);
          setCurrentProject({ projectId: rec.projectId, name: rec.name });
        } finally {
          endSystemAction();
        }
        claimStoreAsLocalWork();
        (window as any).__fh_renderAll?.();
        // Same as after a cloud restore: the view has to be re-applied AFTER
        // the rebuild, or the columns come back empty and the page looks dead.
        setViewMode(state().currentViewMode);
        resolve();
      });
      modal.appendChild(btn);
    }

    const cancelBtn = document.createElement('button');
    cancelBtn.textContent = 'Cancel';
    cancelBtn.style.cssText =
      'display:block;width:100%;padding:12px 16px;margin-top:8px;' +
      'background:transparent;border:1px solid #555;border-radius:8px;' +
      'color:#aaa;font-size:14px;cursor:pointer;';
    cancelBtn.addEventListener('click', () => {
      overlay.remove();
      resolve();
    });
    modal.appendChild(cancelBtn);

    overlay.appendChild(modal);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) { overlay.remove(); resolve(); }
    });
    document.body.appendChild(overlay);
  });
}

function formatTimeAgo(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(ms / 3600000);
  if (hours === 1) return '1 hour ago';
  if (hours < 24) return `${hours} hours ago`;
  if (hours < 48) return 'yesterday';
  const days = Math.round(ms / 86400000);
  return `${days} days ago`;
}

/** When it was last saved, in full: "20:17, Thursday 12.Oct. 2026" (#409).
 *  Every row in the project list carries one, so two copies of the same
 *  project can be told apart at a glance without doing arithmetic on
 *  "3 hours ago". */
const _MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday',
               'Thursday', 'Friday', 'Saturday'];

export function formatSavedStamp(timestamp: number): string {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  const h = d.getHours().toString().padStart(2, '0');
  const m = d.getMinutes().toString().padStart(2, '0');
  return `${h}:${m}, ${_DAYS[d.getDay()]} ${d.getDate()}.${_MONTHS[d.getMonth()]}. ${d.getFullYear()}`;
}

function formatClockTime(timestamp: number): string {
  const d = new Date(timestamp);
  const h = d.getHours().toString().padStart(2, '0');
  const m = d.getMinutes().toString().padStart(2, '0');
  return `${h}:${m}`;
}

async function performRestore(projectId: string, snapshotId: string): Promise<void> {
  const progressEl = document.getElementById('progressOverlay');
  const progressBar = document.getElementById('progressBar') as HTMLElement | null;
  const progressLabel = document.getElementById('progressLabel') as HTMLElement | null;
  if (progressEl) progressEl.classList.remove('hidden');
  if (progressBar) progressBar.style.width = '10%';
  if (progressLabel) progressLabel.textContent = 'Restoring…';

  // Restoring reloads the whole project, which would drop the user back into
  // the default view. Remember where they were so they land back on it.
  const before = state();
  const viewBefore = {
    currentViewMode: before.currentViewMode,
    activeStrips: [...before.activeStrips],
    notesStripVisible: before.notesStripVisible,
    needsStripVisible: before.needsStripVisible,
    activeGroupId: before.activeGroupId,
    centerFid: before.centerFid,
  };

  try {
    if (progressBar) progressBar.style.width = '30%';
    const tree = await api.post<CloudProjectTree>(
      `/projects/${encodeURIComponent(projectId)}/restore/${encodeURIComponent(snapshotId)}`,
      undefined,
      getToken(),
    );
    if (progressBar) progressBar.style.width = '60%';
    if (progressLabel) progressLabel.textContent = 'Loading images…';

    if (state().sortEditingId) closeSortMode();
    beginSystemAction();
    try {
      await applyCloudTreeToStore(tree, undefined, (loaded, total) => {
        if (total === 0) return;
        const pct = 60 + Math.round((loaded / total) * 35);
        if (progressBar) progressBar.style.width = pct + '%';
        if (progressLabel) progressLabel.textContent = `Loading image ${loaded} of ${total}…`;
      });
    } finally {
      endSystemAction();
    }

    // Put the view back the way the user left it. A group or frame that the
    // older snapshot does not contain is simply skipped.
    const after = state();
    const groupStillExists =
      viewBefore.activeGroupId !== null &&
      after.groups.some((g) => g.id === viewBefore.activeGroupId);
    useStore.setState({
      currentViewMode: viewBefore.currentViewMode,
      activeStrips: viewBefore.activeStrips,
      notesStripVisible: viewBefore.notesStripVisible,
      needsStripVisible: viewBefore.needsStripVisible,
      activeGroupId: groupStillExists ? viewBefore.activeGroupId : null,
    });

    if (progressBar) progressBar.style.width = '100%';
    adoptFingerprintsFromStore();   // the restored copy is what the server holds now (#510)
    clearDirtyState();
    (window as any).__fh_renderAll?.();
    // After the rebuild, not before — otherwise renderAll has the last word
    // and drops the user back into the default view.
    setViewMode(viewBefore.currentViewMode);

    const frameStillExists =
      viewBefore.centerFid != null &&
      state().frames.some((f) => String(f.id) === String(viewBefore.centerFid));
    if (frameStillExists) requestAnimationFrame(() => scrollAnchorTo(viewBefore.centerFid));
    showToast('Project restored successfully.');
    setTimeout(() => {
      if (progressEl) progressEl.classList.add('hidden');
      if (isPullIncomplete()) showIncompleteLoadOverlay();
    }, 300);
  } catch (e) {
    if (progressEl) progressEl.classList.add('hidden');
    showToast(asMessage(e, 'Could not restore project.'));
  }
}

export async function flowAccountOrSignIn(): Promise<void> {
  if (isLoggedIn()) {
    await openAccountSettings();
  } else {
    await openAccountModal('login');
    // After login, if there's an unsaved project with frames, save it now.
    if (isLoggedIn()) {
      const cp = getCurrentProject();
      if (!cp.projectId && state().frames.length > 0) {
        // NEVER SILENTLY, WHEN THE CLOUD ALREADY KNOWS THESE SHOTS (#523).
        // Roman's iPad logged in holding a project whose shots the server
        // already had — under its cloud id, which the device had lost — and
        // this line saved it as a second "uboot". A project the server has
        // heard of is asked about; one made from scratch goes up as before.
        if (serverKnowsTheseShots()) {
          trace(`this project has no cloud id, but ${_serverFrameTimes.size || _lastPushedFingerprints.size} of its shots are known to the cloud — asking before saving it as new`);
          const ok = await showConfirm(
            `Save "${cp.name ?? 'this project'}" to the cloud as a NEW project?\n\n` +
            'Its shots already belong to a project in the cloud. If you meant to ' +
            'continue that one, open it from the project list instead.',
          );
          if (ok) await saveNow();
        } else {
          await saveNow();
        }
      }
      // If a cloud project is already loaded, pull latest changes from server.
      // This covers the case where the user was browsing a project while signed
      // out and another device pushed updates in the meantime.
      if (cp.projectId) {
        setTimeout(() => void tryPullFromCloud(), 500);
      }
      // SIGNED IN BY HAND WITH NOTHING OPEN: THE PROJECT LIST COMES (9 Dec, Roman:
      // "when you sign in… should not the open project modal open?"). At a START
      // the app has always done this for a signed-in person with no project (see
      // "surface the project list" at the end of the start); after a sign-in from
      // the Menu it left the person on the empty screen. A project made while
      // signed out is saved above, as before, and no list comes.
      if (!cp.projectId && state().frames.length === 0) {
        trace('signed in by hand with no project open — the project list comes');
        dismissNewProjectModal();
        await openProjectList();
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Device heartbeat: server-side "I'm working" signal.
// All timestamps are SERVER-side — no client clock dependency.
// ---------------------------------------------------------------------------

const HEARTBEAT_INTERVAL_MS = 5_000;
const HEARTBEAT_STALE_MS = 10_000; // heartbeat older than this = device stopped
let _lastUserActivity = 0;
let _deviceLockOverlay: HTMLElement | null = null;
/** Whether the lock is on screen — kept as a plain flag, because the first
 *  time the overlay is made it is born with display:flex (run 173). */
let _lockShown = false;

/**
 * Signal that the user is actively working — keeps the heartbeat sender alive.
 * Call this from any UI that captures input (note modals, draw canvas, etc.)
 * so other devices still see the "10 sec wait" overlay.
 */
export function signalActivity(): void {
  _lastUserActivity = Date.now();
}

/** Send a heartbeat to the server — "this device is actively working". */
/** Guards against a second heartbeat opening the question again while the
 *  first one is still on screen. */

/** The account's total as the last heartbeat gave it — the count is asked for when it moves. */
let _totalAtLastBeat = -1;
async function sendHeartbeat(): Promise<void> {
  const cp = getCurrentProject();
  if (!cp.projectId || !isLoggedIn()) return;
  if (isProjectSwitchInFlight()) return;      // the "open project" is not what is on the screen just now (12 Nov)
  const switchesAtStart = projectSwitchCount();
  try {
    const beat = await api.post<{
      ok: boolean;
      open_setting_conflicts?: number;
      project_updated_at?: number | null;
      project_last_device_id?: string | null;
      storage?: { used: number; limit: number; verified?: boolean; full_limit?: number };
    }>(
      `/projects/${encodeURIComponent(cp.projectId)}/heartbeat`,
      { device_id: getDeviceId(), device_name: getDeviceName() },
      getToken(),
    );

    // Pulls used to happen only on focus, visibility or boot. Sit in front of
    // an open window and scroll, and the other device's work never arrived —
    // the app had no way of hearing about it. The heartbeat already runs every
    // few seconds while someone is working and already talks to the server, so
    // it says when the project last changed. Newer than what we hold, and by
    // someone else, means fetch it — no new timer and no polling loop.
    // BEING THE LAST TO SPEAK IS NOT THE SAME AS HAVING HEARD (#319).
    //
    // This used to skip the pull whenever the last device to write was this one
    // — the exact shortcut #299 removed from the pull path, still living here.
    //
    // It is wrong for the same reason: whoever wrote last says nothing about
    // what the server was holding BEFORE that write. A device that pushes after
    // someone else's work has landed becomes the last writer and then stops
    // asking — for ever, because only another device writing can lift the
    // condition. In the test the tablet reconnected, pushed, and went deaf to a
    // sentence the desktop had put up three seconds earlier.
    //
    // Nothing is lost by removing it. serverHasSomethingNew already compares
    // against what this device has actually TAKEN, so a device that really is
    // up to date still does not pull.
    // The storage figure rides with the heartbeat (9 Nov): a held push wakes
    // when the email is confirmed elsewhere or space is freed — see noteStorage.
    if (beat?.storage) {
      noteStorage(beat.storage, { fromHeartbeat: true });
      // THE HEARTBEAT'S TOTAL IS A HINT, THE COUNT IS THE FIGURE (16 Nov, run 754).
      // Its total is every file the account has in the store; the figure the
      // app shows, and the limit is held against, is the count of the pictures
      // on the cards plus their previews. They differ (Roman's account: 9 MB),
      // so the total is never shown — but when it MOVES, something was added or
      // taken away, and the count is asked for, once. That is how a device
      // hears "over 80 %" after its previews went up, with no save to carry it.
      if (beat.storage.used !== _totalAtLastBeat) {
        _totalAtLastBeat = beat.storage.used;
        void api.get<{ storage?: { used: number; limit: number; verified?: boolean; full_limit?: number } }>('/user/storage', getToken())
          .then((r) => { if (r?.storage) noteStorage(r.storage); })
          .catch(() => { /* the next change asks again */ });
      }
    }
    if (isProjectSwitchInFlight() || projectSwitchCount() !== switchesAtStart || getCurrentProject().projectId !== cp.projectId) return;
    const remoteAt = beat?.project_updated_at ?? null;
    if (remoteAt !== null) {
      if (serverHasSomethingNew({ takenFromServerAt: takenFromServerAt ?? 0 } as DeviceMemory, remoteAt)) {
        trace(`heartbeat: the project changed elsewhere — pulling`);
        await tryPullFromCloud();
      } else if (Date.now() - _lastQuietBeatTrace > 20_000) {
        // SAY WHEN YOU LOOK AND SEE NOTHING (#365).
        //
        // A device that has gone deaf and a device with genuinely nothing to
        // fetch look identical in the log: both say nothing at all. That cost a
        // whole hunt — the desktop sat silent for a minute while the tablet's
        // setup landed on the server four seconds after it stopped listening,
        // and there was no way to tell which of the two was happening.
        //
        // Once every twenty seconds is enough to tell them apart without
        // burying the log.
        _lastQuietBeatTrace = Date.now();
        trace(`heartbeat: nothing new (server ${remoteAt}, mine ${takenFromServerAt ?? 0})`);
      }
    }

    // The heartbeat is the only thing that runs while someone is simply
    // working — scrolling, presenting, not switching windows. So it is where a
    // waiting decision gets noticed, on whichever device the user is at.
    if ((beat?.open_setting_conflicts ?? 0) > 0) {
      await askAboutOpenSettingConflicts(cp.projectId);
    }
  } catch (e) {
    // Silent — except for one answer: the project was deleted (18 Nov). The
    // heartbeat is all a device sends while somebody only looks, so it is where
    // a device learns that the project on its screen is gone.
    const err = e as { status?: number; code?: string };
    if (whatWentWrong(err?.status, err?.code) === 'gone'
        && getCurrentProject().projectId === cp.projectId && projectSwitchCount() === switchesAtStart) {
      trace(`heartbeat: the server says this project was deleted${goneForGood(err?.status, err?.code) ? ' for good' : ''}`);
      noteTheProjectIsGone(cp.projectId, goneForGood(err?.status, err?.code));
    }
  }
}

// ---------------------------------------------------------------------------
// THE MOMENT THE CONNECTION COMES BACK (#298)
//
// Every other way of hearing about the other device needs something from you:
// the heartbeat needs the window in front AND a finger on it within the last
// ten seconds; the push retry needs unsent work and waits forty seconds.
//
// Put the wifi back on and sit still, and nothing asks the server. That is the
// one moment where none of the rules fit — the device knows something changed
// (its own connection), and it is the cheapest possible question to ask.
//
// The browser's `online` event is not trusted on its own: after an airplane
// mode toggle it often never arrives at all. So the connection is watched, and
// either the event or the watch triggers ONE check.
// ---------------------------------------------------------------------------
let _wasOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
let _lastReconnectCheck = 0;

async function checkServerAfterReconnect(): Promise<void> {
  const cp = getCurrentProject();
  // NOT gated on being signed in — that is one of the things this repairs (#304).
  if (!navigator.onLine || !getToken()) return;
  if (Date.now() - _lastReconnectCheck < 3000) return;   // event AND watch fired
  _lastReconnectCheck = Date.now();
  // A project made offline has no cloud id yet: its own upload is the retry's
  // job (it creates the project first). Other projects' copies wait for that
  // save, which asks for them (#523). ASKED NOW, not at the timer's next tick
  // (#524): the iPad never fires the browser's "online" event, so the retry
  // waited up to forty seconds here while the unsent copy waited behind it.
  // NAMED OR NOT (#530): made offline, it goes up as "Untitled …" at once.
  if (!cp.projectId) {
    if (!cp.name && state().frames.length > 0) markSaveOffered();
    retryNow();
    lookForUnsentCopiesSoon(6_000);
    return;
  }

  trace('back online — asking the server what it has');
  // A device that STARTED offline never learned who it was, and everything that
  // syncs asks that first. Ask again now, or it stays a stranger to its own
  // account until somebody reloads it (#304).
  if (!isLoggedIn()) {
    await loadCurrentUser();
    trace(`  who am I: ${isLoggedIn() ? 'signed in now' : 'still unknown'}`);
  }
  if (!isLoggedIn()) return;
  // And whatever OTHER projects left unsent on this device go up too, once
  // the open one is settled (#523).
  lookForUnsentCopiesSoon(6_000);
  // Send first. Anything made offline goes up now rather than in forty seconds,
  // and the pull that follows is not held back by our own unsent work.
  try { await flushSyncNow(); } catch { /* still unreachable */ }
  try {
    const status = await api.get<ProjectStatus>(
      `/projects/${encodeURIComponent(cp.projectId)}/status`, getToken());
    const remoteAt = status.updated_at ?? 0;
    if (serverHasSomethingNew({ takenFromServerAt: takenFromServerAt ?? 0 } as DeviceMemory, remoteAt)) {
      trace(`  the project changed elsewhere (${status.last_device_name || 'another device'}) — pulling`);
      await tryPullFromCloud();
    } else {
      trace('  the server has nothing newer');
    }
  } catch {
    trace('  could not reach the server — will try again');
  }
}

/**
 * The watch, for when the `online` event never comes. It only runs WHILE THE
 * DEVICE IS OFF — there is nothing to watch for otherwise — and stops itself
 * the moment the connection returns. So the normal, connected case carries no
 * timer at all, and the watching case reads one boolean every three seconds and
 * makes no request until the answer changes.
 */
let _offlineWatch: number | null = null;

export function watchForTheConnectionComingBack(): void {
  if (_offlineWatch !== null) return;
  _offlineWatch = window.setInterval(() => {
    if (!navigator.onLine) return;              // still off — keep watching
    window.clearInterval(_offlineWatch!);
    _offlineWatch = null;
    _wasOnline = true;
    void checkServerAfterReconnect();
  }, 3000);
}

function watchTheConnection(): void {
  window.addEventListener('online', () => { void checkServerAfterReconnect(); });
  // Three ways of learning we are off, because no single one is reliable: the
  // browser's event, the state at startup, and — the only one that never lies —
  // a push that came back with no answer at all.
  window.addEventListener('offline', () => { _wasOnline = false; watchForTheConnectionComingBack(); });
  if (!navigator.onLine) { _wasOnline = false; watchForTheConnectionComingBack(); }
}

/** Start sending heartbeats while the user is active. */
function startHeartbeatSender(): void {
  // Track user activity — ANY interaction keeps the heartbeat alive so other
  // devices see the "10 sec wait" overlay. Includes scroll/wheel/mousemove
  // because scrolling through a storyboard without clicking is still "working".
  // TOUCH IT AND IT CATCHES UP (#366).
  //
  // Roman's rule: a device nobody is looking at has no reason to be kept up to
  // date — but the moment somebody touches it, or just starts scrolling, it
  // should catch up. No button, no particular action.
  //
  // It used to only ever ask on the next beat, which is up to five seconds
  // away, and only if the window already had focus. So picking up the iPad and
  // scrolling showed you yesterday for a few seconds, and a desktop sitting
  // behind another window heard nothing at all until it was clicked — which is
  // exactly how a setup made on one device appeared to be lost on the other.
  // TOUCH IT AND IT CATCHES UP (#366).
  //
  // Roman's rule: a device nobody is looking at has no reason to be kept up to
  // date — but the moment somebody touches it, or just starts scrolling, it
  // should catch up. No button, no particular action.
  //
  // It used to ask only on the next beat, up to five seconds away, and only if
  // the window already had focus. So a desktop sitting behind another window
  // heard nothing at all until it was clicked, which is exactly how a setup made
  // on one device appeared to be lost on the other.
  //
  // TOUCH IT AND IT CATCHES UP (#366).
  //
  // Roman's rule: a device nobody is looking at has no reason to be kept up to
  // date — but the moment somebody touches it, or just scrolls, it should catch
  // up. No button, no particular action.
  //
  // Held back twice. First by #368, a card falling off the version it was
  // showing. Then by something stranger: with this on, a device stopped taking
  // the other's writing at all. That turned out to be my own mistake in #371 —
  // "the hand is still warm" was being set whenever the pointer merely left a
  // canvas, so a device with a moving pointer believed somebody was drawing
  // permanently and never fetched. Roman worked it out from the outside: "isn't
  // it because in the time of writing we are not asking for a pull?"
  //
  // ON, AND BEING JUDGED BY HAND (#366).
  //
  // Roman's rule: a device nobody is looking at has no reason to be kept up to
  // date — which is what the app already did — but the moment somebody touches
  // it or scrolls, it should catch up rather than waiting up to five seconds for
  // the next regular check.
  //
  // Switched on three times before and taken off three times, each time because
  // a different test failed: a card, a shooting order, a drawing. The local test
  // server crashed during two of those runs, so it was never clear whether the
  // change breaks something real or merely shifts the timing enough to upset a
  // shaky test setup. Five seconds of behaviour did not justify a fourth round
  // of guessing.
  //
  // OFF, AND STAYING OFF. The fourth attempt failed the same way as the others,
  // and this time on the thing that matters most: with it on, the shooting order
  // can close on you mid-edit again — the exact fault reported and fixed as
  // #357. Nothing is worth reopening that for, least of all five seconds.
  //
  //   const wasQuietFor = Date.now() - _lastUserActivity;
  //   _lastUserActivity = Date.now();
  //   if (wasQuietFor > HEARTBEAT_STALE_MS) void sendHeartbeat();
  const onActivity = () => { _lastUserActivity = Date.now(); };
  document.addEventListener('mousedown', onActivity, true);
  document.addEventListener('touchstart', onActivity, true);
  document.addEventListener('keydown', onActivity, true);
  document.addEventListener('scroll', onActivity, { passive: true, capture: true });
  document.addEventListener('wheel', onActivity, { passive: true, capture: true });
  document.addEventListener('mousemove', onActivity, true);
  document.addEventListener('touchmove', onActivity, { passive: true, capture: true });

  // Send heartbeat every 5 seconds, but ONLY if the user was active in the last 10 seconds
  setInterval(() => {
    if (!getCurrentProject().projectId) return;
    if (!document.hasFocus()) { quietly('  not asking the server: this window is not in front'); return; }
    if (isDeviceLocked()) return;
    if (Date.now() - _lastUserActivity < HEARTBEAT_STALE_MS) {
      void sendHeartbeat();
    } else {
      quietly('  not asking the server: nobody has touched this device for a while');
    }
  }, HEARTBEAT_INTERVAL_MS);
}

type ProjectStatus = {
  updated_at: number;
  last_device_id: string | null;
  last_device_name: string | null;
  heartbeat_at: number | null;
  heartbeat_device_id: string | null;
  heartbeat_device_name: string | null;
  server_now: number;
};

/** Check if another device's heartbeat is alive. Returns the device name if locked, null if clear. */
async function checkHeartbeat(): Promise<string | null> {
  const cp = getCurrentProject();
  if (!cp.projectId || !isLoggedIn()) return null;
  try {
    const status = await api.get<ProjectStatus>(
      `/projects/${encodeURIComponent(cp.projectId)}/status`,
      getToken(),
    );
    if (!status.heartbeat_at || !status.heartbeat_device_id) return null;
    if (status.heartbeat_device_id === getDeviceId()) return null; // our own heartbeat
    const age = status.server_now - status.heartbeat_at;
    if (age < HEARTBEAT_STALE_MS) {
      return status.heartbeat_device_name || 'another device';
    }
    return null;
  } catch {
    return null;
  }
}

function showDeviceLockOverlay(deviceName: string): void {
  if (!_deviceLockOverlay) {
    const el = document.createElement('div');
    el.id = 'deviceLockOverlay';
    el.style.cssText =
      'position:fixed;inset:0;z-index:999999;background:rgba(0,0,0,0.82);' +
      'display:flex;align-items:center;justify-content:center;' +
      'font-family:-apple-system,BlinkMacSystemFont,sans-serif;color:#fff;text-align:center;' +
      'touch-action:none;overscroll-behavior:none;';
    el.innerHTML = `
      <div style="max-width:340px;padding:24px;">
        <div style="font-size:16px;font-weight:600;margin-bottom:8px;" id="deviceLockMsg"></div>
        <div style="font-size:13px;color:#aaa;">Changes will sync automatically.</div>
      </div>`;
    // Block ALL interaction behind the overlay — scroll, touch, wheel.
    // Without this, scrolling the page behind the overlay triggers Zustand
    // subscriber → marks dirty → can interfere with the pull.
    const stopEvent = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
    el.addEventListener('wheel', stopEvent, { passive: false });
    el.addEventListener('touchmove', stopEvent, { passive: false });
    el.addEventListener('scroll', stopEvent, { passive: false });
    document.body.appendChild(el);
    _deviceLockOverlay = el;
  }
  if (!_lockShown) trace(`locked: ${deviceName} is working on this project — waiting for it to go quiet`);
  _lockShown = true;
  _deviceLockOverlay.style.display = 'flex';
  // Prevent body scrolling while overlay is visible
  document.body.style.overflow = 'hidden';
  const msgEl = document.getElementById('deviceLockMsg');
  if (msgEl) msgEl.textContent = `Your ${deviceName} is working on this project — please wait 10sec for sync to start working here.`;
}

// ---------------------------------------------------------------------------
// Incomplete-load overlay: shown when a pull failed to fetch all content.
// Blocks interaction (like device lock), offers Retry / Dismiss.
// ---------------------------------------------------------------------------
let _incompleteLoadOverlay: HTMLElement | null = null;

function showIncompleteLoadOverlay(): void {
  if (!_incompleteLoadOverlay) {
    const el = document.createElement('div');
    el.id = 'incompleteLoadOverlay';
    el.style.cssText =
      'position:fixed;inset:0;z-index:999999;background:rgba(0,0,0,0.82);' +
      'display:flex;align-items:center;justify-content:center;' +
      'font-family:-apple-system,BlinkMacSystemFont,sans-serif;color:#fff;text-align:center;' +
      'touch-action:none;overscroll-behavior:none;';
    el.innerHTML = `
      <div style="max-width:340px;padding:24px;">
        <div style="font-size:16px;font-weight:600;margin-bottom:8px;">
          Couldn’t load all content
        </div>
        <div style="font-size:13px;color:#aaa;margin-bottom:20px;">
          Check your internet connection and try again.
        </div>
        <div style="display:flex;gap:12px;justify-content:center;">
          <button id="incompleteRetryBtn" style="
            padding:10px 24px;border-radius:8px;border:none;
            background:#fff;color:#000;font-size:14px;font-weight:600;
            cursor:pointer;">Retry</button>
          <button id="incompleteDismissBtn" style="
            padding:10px 24px;border-radius:8px;border:1px solid #555;
            background:transparent;color:#aaa;font-size:14px;font-weight:500;
            cursor:pointer;">Dismiss</button>
        </div>
      </div>`;
    const stopEvent = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
    el.addEventListener('wheel', stopEvent, { passive: false });
    el.addEventListener('touchmove', stopEvent, { passive: false });
    el.addEventListener('scroll', stopEvent, { passive: false });
    document.body.appendChild(el);
    _incompleteLoadOverlay = el;

    // Retry: pull again from cloud
    el.querySelector('#incompleteRetryBtn')!.addEventListener('click', () => {
      hideIncompleteLoadOverlay();
      void tryPullFromCloud();
    });
    // Dismiss: let user work, but _pullIncomplete stays true (no push/save)
    el.querySelector('#incompleteDismissBtn')!.addEventListener('click', () => {
      hideIncompleteLoadOverlay();
    });
  }
  _incompleteLoadOverlay.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}

function hideIncompleteLoadOverlay(): void {
  if (_incompleteLoadOverlay) {
    _incompleteLoadOverlay.style.display = 'none';
    document.body.style.overflow = '';
  }
}

function hideDeviceLockOverlay(): void {
  if (_deviceLockOverlay) {
    if (_lockShown) trace('unlocked: the other device went quiet');
    _lockShown = false;
    _deviceLockOverlay.style.display = 'none';
    document.body.style.overflow = '';
  }
}

function isDeviceLocked(): boolean {
  return _deviceLockOverlay !== null && _deviceLockOverlay.style.display !== 'none';
}

/**
 * Gate function: check heartbeat, show overlay if another device is active,
 * wait until it stops, then pull and unlock. Returns when safe to proceed.
 */
/**
 * THE TEN-SECOND LOCK IS OFF (#521, Roman, 16 September evening). It was put
 * in when a sync could land on top of what the person was doing. The sync now
 * judges every shot, version and setting by when it was changed, waits for a
 * drawing hand, leaves an order being dragged or a break being named alone,
 * and asks only when two people change the same shooting order apart — so
 * two people simply work, and the sync merges. The overnight full run of 16
 * September is the proof either way; the switch below puts it back in one
 * line if the night says otherwise.
 */
const DEVICE_LOCK_ON = false;

async function waitForDeviceLock(): Promise<void> {
  if (!DEVICE_LOCK_ON) return;
  const lockedBy = await checkHeartbeat();
  if (!lockedBy) return; // no other device active — proceed

  showDeviceLockOverlay(lockedBy);
  // Poll every 5 seconds until the heartbeat goes stale
  while (true) {
    await new Promise(r => setTimeout(r, HEARTBEAT_INTERVAL_MS));
    const stillLocked = await checkHeartbeat();
    if (!stillLocked) {
      // Other device stopped — pull latest and unlock
      await tryPullFromCloud();
      hideDeviceLockOverlay();
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// Pull-on-focus: when the tab becomes visible, check heartbeat FIRST,
// then pull if safe.
// ---------------------------------------------------------------------------

let pullOnFocusActive = false;
let lastKnownUpdatedAt: number | null = null;

/**
 * WHEN THIS DEVICE LAST *TOOK* SOMETHING FROM THE SERVER (#299).
 *
 * "Is there anything new for me?" used to be answered against the last time
 * this device SPOKE to the server — and a push counts as speaking. So a device
 * could push, mark itself current, and never have fetched what the server was
 * already holding.
 *
 * That is exactly how an iPad lost two drawings: its pull was held back by an
 * unsent setting, the desktop's work landed, the iPad then pushed, declared
 * itself up to date, and from that moment the newest change on the server was
 * its own — so it never asked again.
 *
 * Speaking is not listening. Only a pull moves this. `lastKnownUpdatedAt` keeps
 * its own, different job: it is the "what I had seen when I made this change"
 * mark that a push sends up, and the server uses it to tell a change made on
 * top of someone else's from two made blind.
 */
let takenFromServerAt: number | null = null;
let pullInFlight = false;
let lastPullAt = 0;
const PULL_COOLDOWN_MS = 3_000; // Don't check more often than every 3s

// ---------------------------------------------------------------------------
// ASK ONLY FOR WHAT CHANGED (#280)
//
// A pull used to fetch the whole project — every frame, version, image and
// drawing — to answer "has anything happened?". On a 45-frame project that is
// 500+ rows read, on every pull, for a one-word edit somewhere.
//
// Now the device says when it last heard, and the server sends only what has
// arrived since. The delta is folded into the copy held here, which produces a
// whole project again, and everything downstream — the conflict check, the
// keep-local merge, the rebuild — runs on that, unchanged.
//
// Held in memory only, on purpose. After a restart there is nothing to fold
// into, so the first pull asks for everything, once. That is the safe way to be
// wrong: a full pull always works.
// ---------------------------------------------------------------------------

/** Turn deltas off in one line if a device ever misbehaves. */
const DELTA_PULL = true;

let _heldTree: CloudProjectTree | null = null;
/** The rows the last push carried, by id — cleared the moment a pull applies anything (A1). */
let _lastSent: SentRows | null = null;
let _heldTreeProjectId: string | null = null;
/** The SERVER's clock as of its last answer. Never this device's. */
let _heardAt = 0;

/**
 * Remember a whole project as the ground this device stands on.
 *
 * PUSHING IS NOT HEARING (#320).
 *
 * The reply to a push is the whole project as the server now holds it, so it is
 * good ground to stand on and is kept. But it was also moving `_heardAt` — the
 * mark that says "I have been told everything up to here" — and that is a lie,
 * because the push path keeps the reply's SETTINGS and throws its FRAMES away.
 *
 * So a device would push, quietly record itself as current as of that moment,
 * and never ask for the frames it had just been handed and discarded. In the
 * test the tablet reconnected, pushed, and never saw a sentence the desktop had
 * written seconds earlier — not slowly, never.
 *
 * The same rule as #299 and #319, in the last place it was still broken: only a
 * PULL may move the mark. Standing on the tree is fine; claiming to have heard
 * it is not.
 */
function holdTree(projectId: string, tree: CloudProjectTree, heard: boolean): void {
  _heldTree = tree;
  _heldTreeProjectId = projectId;
  if (heard && tree.server_now) _heardAt = tree.server_now;
}

/** The server's clock at our last answer — saved with the project (#284). */
export function getHeardAt(): number { return _heardAt; }
export function adoptHeardAt(at: number | undefined): void {
  if (typeof at === 'number' && at > 0) _heardAt = at;
}

export function forgetHeldTree(): void {
  _heldTree = null;
  _lastSent = null;
  _heldTreeProjectId = null;
  _heardAt = 0;
}

/**
 * Can this pull ask for changes only?
 *
 * Two ways to have ground to stand on: the copy held since the last answer, or
 * — after a restart, when that copy is gone but the project is still on the
 * device — the frames themselves (#285). Either way the one thing that cannot
 * be guessed is WHEN we last heard, which is why it is saved (#284).
 */
function deltaIsSafe(projectId: string): boolean {
  if (!DELTA_PULL || _heardAt <= 0) return false;
  // ONE WAY ONLY: the copy held since the last answer (#306).
  //
  // There used to be a second — after a restart, when that copy is gone, a
  // SKELETON built from the frames on the device (#285). It cost two days. A
  // skeleton has names and places but not content, and the fold keeps its rows
  // for everything the delta does not mention, so whatever the skeleton leaves
  // out becomes the truth:
  //
  //   #302  it left out the server's times, and every push then claimed to have
  //         seen nothing, so the server raised a picker against the same device
  //   #306  it left out each version's TYPE, so the apply crashed on
  //         `type.startsWith` — every pull, on every reload, on both devices
  //
  // Both are the same mistake: a partial copy standing in for a real one. The
  // next missing field would be the third. So after a restart the first pull
  // asks for the whole project — one honest answer — and delta pulls resume
  // from there, folded onto something real.
  return _heldTree !== null && _heldTreeProjectId === projectId;
}


// Image-count safeguard: tracks how many images the project had after the last
// successful sync or pull. If the count drops to 0 unexpectedly, we refuse to
// push — this prevents a corrupt (imageless) state from overwriting good cloud data.
let _lastKnownImageCount = 0;
// Frame count guard: tracks how many frames the project had after the last
// successful sync or pull. If the count drops unexpectedly (without matching
// tombstones), we refuse to push — prevents partial/corrupt pushes from
// wiping good cloud data.
let _lastKnownFrameCount = 0;
// _pullIncomplete flag lives in currentProject.ts (avoids circular import).
// Set via setPullIncomplete() after a pull — blocks IDB autosave + sync push.

// ---------------------------------------------------------------------------
// Frame fingerprinting — used for delta push to detect which frames changed.
// After each successful push, we store a fingerprint (simple string hash) for
// every frame. At push time, we recompute fingerprints and only include frames
// whose fingerprint differs from the stored one (or that are new).
// ---------------------------------------------------------------------------
const _lastPushedFingerprints = new Map<string, string>();

/**
 * What the server's timestamp is for each frame, as far as we know.
 *
 * Deliberately NOT stored on the frames themselves: every push would then
 * rewrite thirty frame objects, the change-tracker would read that as the user
 * editing everything, and the app would push again — a loop. Keeping it beside
 * the fingerprints touches no application state at all.
 */
const _serverFrameTimes = new Map<string, number>();

/** Clear fingerprints (on project switch, new pull, etc.). Next push sends all. */
/**
 * Record the current store as "what the server has".
 *
 * After a pull the store IS the server's state. Clearing the record instead
 * made every frame look changed, so the device immediately pushed the entire
 * project back — which made the other device pull, and re-push in turn. Two
 * devices bouncing the same frames between them, visible in the log as a pull
 * followed seconds later by a 30/30 push.
 *
 * Frames the user changed while the pull was being applied are NOT covered by
 * this: those are kept local by the merge and stay different from the server's
 * version, so they still show as changed on the next push.
 */
/**
 * Server ids of frames that differ from what the server last received.
 *
 * This is the honest answer to "what have I changed". The reference-based
 * tracker misses almost everything, because drawing, notes and photos modify a
 * frame in place and its identity never changes — so a merge asking that
 * tracker sees nothing to protect and lets the cloud overwrite real work.
 */
export function framesNeedingPush(): Set<string> {
  const s = state();
  const out = new Set<string>();
  s.frames.forEach((f, i) => {
    if (!f.serverFrameId) return;                       // new frames are handled separately
    if (_lastPushedFingerprints.size === 0) return;     // nothing to compare against yet
    if (_lastPushedFingerprints.get(f.serverFrameId) !== frameFingerprint(f, i, s)) {
      out.add(f.serverFrameId);
    }
  });
  return out;
}

/** The project's own settings — need definitions, setups, groups, sort orders
 *  and so on. None of them belong to a frame, so no frame fingerprint moves
 *  when they change, and the "nothing changed" check threw the push away.
 *  Renaming a needs category on the iPad never reached the desktop because of
 *  it. */
function projectMetaFingerprint(s: ReturnType<typeof state>): string {
  return JSON.stringify([
    s.needDefinitions, s.setups, s.nextSetupId, s.groups,
    s.sortOrders, s.nextSortOrderId, s.activeSortOrderId,
    s.storyFlowBreaks, s.camAspectRatio, s.exportMeta,
    s.portraitMode, s.projectType, s.stripTagInfoDismissed,
    // The names of the three strips (#408). They ride in the metadata blob on
    // every push, but nothing here counted them, so renaming one and touching
    // nothing else came out as "nothing changed — not sending".
    s.stripDefs,
    s.columnNames,
  ]);
}

let _lastPushedMeta = '';

/**
 * A PROJECT'S KIND NEVER CHANGES (24 Oct, Roman's Workflow 03 came back as a
 * fitting: RATIO gone, fitting bars). Nothing in the app lets the user change
 * a project's kind, so a push that would write a different kind than the
 * server holds is carrying the kind of some OTHER project — the one just
 * left or just started. The server's kind is kept, and the log says so.
 */
let _serverKind: ProjectType | null = null;
function keptKind(local: ProjectType): ProjectType {
  if (_serverKind && _serverKind !== local) {
    trace(`  project kind kept as the server's: ${_serverKind} (this device said ${local} — not written)`);
    return _serverKind;
  }
  return local;
}
/** The name the server was last given; null = we do not know yet. */
let _lastPushedName: string | null = null;

/** True when the project's settings have changed since the last successful
 *  push. Empty means "we do not know yet", which must not count as unsent. */
export function projectSettingsUnsent(): boolean {
  if (settingsNeedPush()) return true;
  if (_lastPushedMeta === '') return false;
  return projectMetaFingerprint(state()) !== _lastPushedMeta;
}

export function adoptFingerprintsFromStore(): void {
  const s = state();
  _lastPushedMeta = projectMetaFingerprint(s);
  _lastPushedName = getCurrentProject().name;   // what the server holds, as of now
  // Forget timestamps for frames that are gone, so the counts stay honest.
  const alive = new Set(s.frames.map((f) => f.serverFrameId).filter(Boolean) as string[]);
  for (const id of [..._serverFrameTimes.keys()]) if (!alive.has(id)) _serverFrameTimes.delete(id);
  _lastPushedFingerprints.clear();
  s.frames.forEach((f, i) => {
    if (!f.serverFrameId) return;      // never sent — must still go up
    _lastPushedFingerprints.set(f.serverFrameId, frameFingerprint(f, i, s));
  });
  trace(`  recorded ${_lastPushedFingerprints.size} frames as matching the server`);
  // A sync went through: previews that missed their picture's upload go now (27 Oct).
  void import('./picts').then((m) => m.sendUnsentPreviews()).catch(() => { /* next sync */ });
}

/** Hand the last-sent record to the local snapshot, and take it back on boot. */
/** The name the "taken up to" mark rides under, beside the shots' times. */
const TAKEN_AT = '__takenAt';
export function exportPushedFingerprints(): Record<string, string> {
  const out: Record<string, string> = Object.fromEntries(_lastPushedFingerprints);
  // The server timestamps ride along under a reserved key, so a restart does
  // not lose them and fall back to whole-project conflict checking.
  // …AND WHAT THIS DEVICE HAS TAKEN FROM THE SERVER, UP TO WHEN (13 Nov).
  //
  // Roman's iPad: at every start the app fetched the whole of WF 7 again and
  // rebuilt the screen three times — two seconds in which it did not answer.
  // "pull: remote is newer (Tablet)": the Tablet was this very iPad. After a
  // restart the app had forgotten that it already holds everything up to the
  // server's last change, counted itself as having taken nothing (0), and so
  // every project on the server was "newer".
  //
  // The mark is written INTO THE SAME SAVE as the project it describes, so the
  // two cannot disagree: a save made before something was taken carries the
  // older mark, and the start fetches as it always did. It only ever moves
  // when something has been taken and is on the screen (#299) — never by
  // sending. If it is missing or older than the server, nothing changes from
  // before: the project is fetched.
  out['__serverTimes'] = JSON.stringify({ ...Object.fromEntries(_serverFrameTimes), [TAKEN_AT]: takenFromServerAt ?? 0 });
  return out;
}
export function importPushedFingerprints(m: Record<string, string>): void {
  _lastPushedFingerprints.clear();
  _serverFrameTimes.clear();
  // (the mark belongs to the save being put in place — an older save without
  // one counts as "nothing taken", as every save did before 13 Nov)
  let taken: number | null = null;
  for (const [k, v] of Object.entries(m)) {
    if (k === '__serverTimes') {
      try {
        for (const [id, t] of Object.entries(JSON.parse(v) as Record<string, number>)) {
          if (id === TAKEN_AT) { if (typeof t === 'number' && t > 0) taken = t; continue; }
          _serverFrameTimes.set(id, t);
        }
      } catch { /* start without them; the next pull refills */ }
      continue;
    }
    _lastPushedFingerprints.set(k, v);
  }
  // Drop anything for frames that no longer exist, so the counts are honest and
  // two devices with the same project report the same numbers.
  const known = new Set(Object.keys(m).filter((k) => k !== '__serverTimes'));
  for (const id of [..._serverFrameTimes.keys()]) if (!known.has(id)) _serverFrameTimes.delete(id);
  takenFromServerAt = taken;
  trace(`  restored ${_lastPushedFingerprints.size} frames known to be on the server` +
        ` · ${_serverFrameTimes.size} with a timestamp` +
        (taken ? ` · holds everything the server had up to ${new Date(taken).toLocaleTimeString()}` : ' · no mark of what was taken — the project is fetched'));
}

/** Any shot whose content differs from what the server was last given (#521).
 *  Only asked when nothing is marked — a change made while a sync was being
 *  applied. Cheap: the same fingerprints the push computes. */
export function anyShotUnsent(): boolean {
  if (_lastPushedFingerprints.size === 0) return false;    // never pushed: not this question
  const s = state();
  stampChangedContent(getCurrentProject().projectId);
  return s.frames.some((f, i) => {
    const key = f.serverFrameId || `new_${f.id}`;
    return _lastPushedFingerprints.get(key) !== frameFingerprint(f, i, s);
  });
}

/** Mark one frame as no longer known to match the server. */
export function forgetPushedFingerprint(serverFrameId: string): void {
  _lastPushedFingerprints.delete(serverFrameId);
}

/** Stop treating one frame as having unsent local work.
 *
 *  Used after a conflict is decided: the server now holds the answer for that
 *  frame, so the local copy must not be defended as "mine". Left dirty, the
 *  pull keeps the local version instead of the decided one and then pushes it
 *  back up, which is how a settled conflict came undone. */

export function clearPushedFingerprints(): void {
  _lastPushedFingerprints.clear();
  _lastPushedMeta = '';
  _lastPushedName = null;
  _serverKind = null;   // a new identity: its kind is whatever it is started as
}

/**
 * Forget everything we remember about the PREVIOUS project.
 *
 * The frame/image guards below refuse to push when the current project looks
 * emptier than the last one. Those counters used to survive a project switch,
 * so creating a fresh project (1 frame, no images) right after working on a
 * full one made the guard cancel the very first upload — silently, while the
 * app still reported a successful save. Every switch must reset them.
 */
/**
 * Forget that the server ever held this project's frames (#465).
 *
 * Needed by SAVE AS NEW and nothing else. The push decides between "send only
 * what changed" and "send everything" from three facts, and two of them are
 * these memories. Left in place, saving the work as a NEW project would send
 * three frames of thirty-three and quietly leave the rest behind — the work
 * would look saved and would not be.
 */
/** Does this device remember the server holding any of the shots on screen?
 *  Empty for a project made from scratch; full for a cloud project (#523). */
export function serverKnowsTheseShots(): boolean {
  return _serverFrameTimes.size > 0 || _lastPushedFingerprints.size > 0;
}

export function forgetTheServerEverHadIt(): void {
  _serverFrameTimes.clear();
  resetProjectSyncGuards();
}

export function resetProjectSyncGuards(): void {
  // THE PICTURES OF THE PROJECT THAT IS LEFT ARE LET GO (16 Nov, Roman: "you don't
  // need pictures of another project on your app"). Every picture ever fetched
  // was kept here for the whole session, so that a fetch need not download it
  // twice — and nothing ever took one out. Open WF 7 (261 pictures, about
  // 300 MB), then a fitting, then another project: all of them stayed in the
  // page's memory until the app was restarted, which on the iPad is the likely
  // reason the page was sometimes thrown out and started anew. The open
  // project's pictures are held by the project itself; this is only the copy
  // kept beside it, and it starts empty with every project.
  if (r2ImageCache.size > 0) { trace(`  ${r2ImageCache.size} picture(s) of the project before are let go from APP MEMORY (the side copy of what was fetched)`); r2ImageCache.clear(); }
  _serverKind = null;
  _lastKnownImageCount = 0;
  _lastKnownFrameCount = 0;
  _lastPushedFingerprints.clear();
  // ...including the copy the delta pull folds into. Keeping it would let one
  // project's frames be merged into another's (#280).
  forgetHeldTree();
  // Deletions belong to the project they were made in (#327). Carried over,
  // they were sent up under the NEXT project's id — telling the server to
  // delete frames it had never heard of, and weakening the guard that refuses
  // a push which loses frames.
  if (_pendingTombstones.length > 0) {
    trace(`  ${_pendingTombstones.length} unsent deletion(s) belonged to the last project — dropped`);
    _pendingTombstones = [];
  }
}

/**
 * Compute a lightweight fingerprint for a frame and all its strip versions.
 * Captures: label, sort_order, crop, hidden, text, strokes count, r2Key,
 * setupId, stripLabels, and per-version data (label, type, hidden, starred,
 * setupTagged, r2Key/bgImage, strokes count).
 *
 * Intentionally cheap — string concat, no crypto hash. A false positive
 * (fingerprint same but data changed) is extremely unlikely. A false negative
 * (fingerprint changed but data identical) just means we send an extra frame.
 */
/**
 * What is IN a frame — deliberately not WHERE it is (#294).
 *
 * With the position in here, dragging one frame made all forty-five look
 * changed: forty-five rows written, and every one of them able to overwrite a
 * newer note from the other device. The arrangement travels as its own item now.
 */
function frameFingerprint(f: Frame, _sortOrder: number, s: { stripVersions: Record<string, Record<number, Version[]>>; frameNeeds: Record<number, FrameNeedState>; frameNotes: Record<number, FrameNoteState> }): string {
  const parts: string[] = [
    f.label,
    String(f.cropW),
    String(f.cropH),
    f.hidden ? '1' : '0',
    f.textContent || '',
    f.tableData ? JSON.stringify(f.tableData) : '',
    strokesFp(f.strokes),
    pictureFp(f.r2Key, f.src),
    f.setupId || '',
    f.stripLabels ? JSON.stringify(f.stripLabels) : '',
    f.note || '',
    String(f.scribbles?.length || 0),
  ];
  // Include versions for each strip — unless it is the one blank placeholder
  // a strip gets when it is first shown (#518, Roman's log 16 September).
  // The push never sends that placeholder (#358), but it counted here: showing
  // a strip made every shot look changed, 41 rows went up with no time, the
  // server refused them all, and a forced fetch repainted everything. That was
  // the "slower" strip button and the flash after it.
  for (const stripType of ['ver', 'floor', 'refs']) {
    const vers = s.stripVersions[stripType]?.[f.id];
    if (vers && !untouchedStrip(vers)) {
      for (const v of vers) {
        parts.push(
          `${stripType}:${v.label}|${v.type}|${v.hidden ? 1 : 0}|${versionStars(v)}|${v.setupTagged || ''}|${pictureFp(v.r2Key, v.bgImage)}|${strokesFp(v.strokes)}|${v.note || ''}`,
        );
      }
    }
  }
  // Include per-frame needs state — unless it is the untouched one every card
  // gets when the column is shown (#510, blankNeeds/blankNote).
  const fn = s.frameNeeds[f.id];
  if (fn && !blankNeeds(fn)) parts.push('needs:' + JSON.stringify(fn));
  // Include per-frame notes state
  const fnote = s.frameNotes[f.id];
  if (fnote && !blankNote(fnote)) parts.push('notes:' + JSON.stringify(fnote));
  return parts.join('\x00');
}

// ---------------------------------------------------------------------------
// Tombstones — track explicit user deletions so other devices remove them too.
// Pending tombstones are accumulated locally and flushed in the next push.
// ---------------------------------------------------------------------------
interface Tombstone {
  id: string;
  entity_type: 'frame' | 'version';
  entity_id: string;   // serverFrameId or serverVersionId
  deleted_at: number;
  device_id: string;
}

let _pendingTombstones: Tombstone[] = [];

/** Deletions this device has made that the server has not taken yet, so the
 *  local save can hold on to them across a restart (#327). */
export function exportPendingTombstones(): Tombstone[] {
  return [..._pendingTombstones];
}

/**
 * Take them back on boot. Anything already here is kept — this only adds — and
 * the same deletion arriving twice is harmless, because the server ignores a
 * tombstone it already holds.
 */
export function adoptPendingTombstones(list: Tombstone[] | undefined): void {
  if (!list || list.length === 0) return;
  const known = new Set(_pendingTombstones.map((t) => t.id));
  let added = 0;
  for (const t of list) {
    if (known.has(t.id)) continue;
    _pendingTombstones.push(t);
    added++;
  }
  if (added > 0) {
    trace(`  ${added} deletion(s) still to send, remembered from before`);
    markSomethingToSend();
  }
}

/**
 * Record a tombstone for an explicit user deletion.
 * Only records if the entity has a server ID (i.e. it was synced to cloud).
 * Called from frame/version delete handlers in actions.ts and overview.ts.
 */
export function recordTombstone(entityType: 'frame' | 'version', serverEntityId: string | undefined): void {
  if (!serverEntityId) return; // Never synced — no tombstone needed
  _pendingTombstones.push({
    id: crypto.randomUUID(),
    entity_type: entityType,
    entity_id: serverEntityId,
    deleted_at: Date.now(),
    device_id: getDeviceId(),
  });
  // Say out loud that there is something to send (#317). Without this the
  // tombstone sat in memory waiting for some unrelated change to carry it, and
  // a deletion made offline never travelled at all.
  markSomethingToSend();
}


function startPullOnFocus(): void {
  if (pullOnFocusActive) return;
  pullOnFocusActive = true;

  // Start the heartbeat sender
  startHeartbeatSender();
  watchTheConnection();          // and the one check when the wifi returns (#298)

  const safePull = async () => {
    // CRITICAL: cancel any pending push and block new pushes FIRST.
    // Without this, a stale debounce timer could push old local data to the
    // server, overwriting newer changes from another device.
    cancelPendingPush();
    setPullInFlight(true);

    // Check heartbeat — if another device is active, show overlay & wait.
    // Start pull in parallel so data is ready the instant the lock clears.
    const pullP = tryPullFromCloud().catch(() => {});
    await Promise.all([waitForDeviceLock(), pullP]);
    // One final pull after lock clears to catch last-second pushes
    if (!isDeviceLocked()) {
      try { await tryPullFromCloud(); } catch {}
    }

    setPullInFlight(false);
  };

  // visibilitychange fires on tab switches; focus fires on app switches.
  // Both also flush-push when LEAVING (hidden/blur) to get data to server ASAP.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void safePull();
    } else if (document.visibilityState === 'hidden') {
      // Redundant with currentProject.ts listener, but ensures coverage
      // when switching apps (not just tabs).
      void flushSyncNow();
    }
  });
  window.addEventListener('focus', () => void safePull());
  window.addEventListener('blur', () => void flushSyncNow());

  // No periodic poll — pull-on-focus + wake-from-idle cover all cases.
  // This keeps server requests to a minimum.

  // Wake-from-idle: if idle 10+ seconds and user interacts (mouse, scroll,
  // keyboard), treat it like a focus event — cancel pushes, check heartbeat,
  // pull from server.  This covers the case where the Desktop browser window
  // stayed visible & focused the whole time (no blur/focus events fire) but
  // the user was working on iPad.  safePull() handles everything:
  //   cancel pending push → block new pushes → heartbeat check → pull → unblock.
  let _lastInteraction = Date.now();
  let _idleWakeCooldown = false;   // prevent rapid-fire safePull calls
  function onWakeFromIdle(): void {
    const now = Date.now();
    if ((now - _lastInteraction) > HEARTBEAT_STALE_MS && !_idleWakeCooldown) {
      _idleWakeCooldown = true;
      // Debounce: only one safePull per wake-up, cool down for 5 seconds
      setTimeout(() => { _idleWakeCooldown = false; }, 5_000);
      console.log('[sync] wake-from-idle detected, pulling from server');
      void safePull();
    }
    _lastInteraction = now;
  }
  document.addEventListener('mousedown', onWakeFromIdle, true);                       // Desktop
  document.addEventListener('touchstart', onWakeFromIdle, { passive: true, capture: true }); // iPad/iPhone
  document.addEventListener('mousemove', onWakeFromIdle, true);                        // Desktop
  document.addEventListener('scroll', onWakeFromIdle, { passive: true, capture: true });     // all
  document.addEventListener('wheel', onWakeFromIdle, { passive: true, capture: true });      // Desktop
  document.addEventListener('keydown', onWakeFromIdle, true);                          // Desktop (+ iPad ext keyboard)
}

/**
 * Compare a local frame + its versions to a cloud frame + its versions.
 * Returns true if they're effectively the same content (no merge needed).
 */
function framesMatch(
  localFrame: Frame,
  localVersions: Version[],
  cloudFrame: Frame,
  cloudVersions: Version[],
): boolean {
  // Compare basic frame properties
  if (localFrame.label !== cloudFrame.label) return false;
  if (localFrame.textContent !== cloudFrame.textContent) return false;
  if (JSON.stringify(localFrame.tableData) !== JSON.stringify(cloudFrame.tableData)) return false;
  if (JSON.stringify(localFrame.strokes) !== JSON.stringify(cloudFrame.strokes)) return false;
  if (JSON.stringify(localFrame.scribbles || []) !== JSON.stringify(cloudFrame.scribbles || [])) return false;
  // Compare version count
  if (localVersions.length !== cloudVersions.length) return false;
  // Compare each version
  for (let i = 0; i < localVersions.length; i++) {
    const lv = localVersions[i], cv = cloudVersions[i];
    if (lv.type !== cv.type) return false;
    if (lv.label !== cv.label) return false;
    if (JSON.stringify(lv.strokes) !== JSON.stringify(cv.strokes)) return false;
    // Images: both might be data URLs or both empty — if either has content and the other doesn't, they differ
    if (!!lv.bgImage !== !!cv.bgImage) return false;
  }
  return true;
}

/**
 * Merge cloud and local frames. Cloud frames form the base.
 * Local frames that differ from their cloud counterpart (by position)
 * are inserted as duplicates right after the cloud frame, with "?" appended.
 * Extra local frames (beyond cloud count) are appended at the end.
 */
function mergeFrames(
  cloudFrames: Frame[],
  cloudVersions: Record<number, Version[]>,
  localFrames: Frame[],
  localVersions: Record<number, Version[]>,
): { frames: Frame[]; versions: Record<number, Version[]> } {
  const merged: Frame[] = [];
  const mergedVersions: Record<number, Version[]> = {};
  let nextId = Math.max(
    ...cloudFrames.map((f) => f.id),
    ...localFrames.map((f) => f.id),
    0,
  ) + 1;

  const maxLen = Math.max(cloudFrames.length, localFrames.length);

  for (let i = 0; i < maxLen; i++) {
    const cf = cloudFrames[i];
    const lf = localFrames[i];

    if (cf && !lf) {
      // Only in cloud — keep as is
      merged.push(cf);
      mergedVersions[cf.id] = cloudVersions[cf.id] || [];
    } else if (!cf && lf) {
      // Only in local (extra frames) — add with "?" marker
      const dupId = nextId++;
      merged.push({ ...lf, id: dupId, label: (lf.label || String(i + 1)) + '?' });
      mergedVersions[dupId] = (localVersions[lf.id] || []).map((v, vi) => ({ ...v, id: vi + 1 }));
    } else if (cf && lf) {
      // Both exist at this position — always keep cloud frame
      merged.push(cf);
      mergedVersions[cf.id] = cloudVersions[cf.id] || [];

      // If local differs, insert duplicate right after
      const cv = cloudVersions[cf.id] || [];
      const lv = localVersions[lf.id] || [];
      if (!framesMatch(lf, lv, cf, cv)) {
        const dupId = nextId++;
        merged.push({ ...lf, id: dupId, label: (lf.label || String(i + 1)) + '?' });
        mergedVersions[dupId] = lv.map((v, vi) => ({ ...v, id: vi + 1 }));
      }
    }
  }

  return { frames: merged, versions: mergedVersions };
}

let _lastHeldBackTrace = 0;
/** One line for a repeated refusal, not one per attempt (#496, run 171). A
 *  device that had gone silent for a minute gave no reason in the log. */
const _quietSaid = new Map<string, number>();
function quietly(msg: string): void {
  const at = _quietSaid.get(msg) ?? 0;
  if (Date.now() - at < 20_000) return;
  _quietSaid.set(msg, Date.now());
  trace(msg);
}
/** So a heartbeat that finds nothing says so, but only now and then (#365). */
let _lastQuietBeatTrace = 0;
/** ...and the same for "not fetching while somebody is drawing" (#371). */
let _lastHandBusyTrace = 0;
/** ...and for "not fetching while a shooting order is open" (#380). */
let _lastOrderBusyTrace = 0;

async function tryPullFromCloud(force = false): Promise<void> {
  // Did the rebuild actually begin? A pull that dies on the way to the server
  // has touched nothing, and must not be tidied up as though it had (#325).
  let storeWasRebuilt = false;
  // `force` is for taking the result of a decided conflict. That call happens
  // at the TAIL of a push, so the ordinary "never pull during a push" guard
  // turned it into a silent no-op — the device asked the question, heard the
  // answer, and then skipped the one pull that would have applied it. Every
  // early exit is traced here, so a pull can never again vanish unseen.
  if (pullInFlight) { quietly('  not fetching: another fetch is still running'); return; }
  // NOT WHILE A PROJECT IS BEING OPENED (12 Nov, Roman's phone: "it mixed up the
  // two projects"). Opening puts the new project's shots on the screen first
  // and loads its pictures — twenty seconds for a big one — and only then calls
  // it the open project. A fetch in that time was still for the OLD project:
  // its answer was laid over the NEW project's shots, the new shots were "kept
  // as local work" inside the old project, and both went on mixed (9x16 proj
  // and WF 7, 30 shots). He had shot photos in the old one seconds before, so
  // the heartbeat had something to fetch; a tap while WF 7 was loading set it off.
  if (isProjectSwitchInFlight()) { quietly('  not fetching: a project is being opened'); return; }
  const switchesAtStart = projectSwitchCount();
  // NOR WHILE A PHOTO IS LANDING (11 Nov — see holdSyncFor): the next heartbeat brings it.
  { const why = syncHeldBecause(); if (why) { quietly(`  not fetching: ${why}`); return; } }
  // NOT WHILE THE CAMERA IS OPEN (25 Oct): a pull redraws every card, which
  // stalls the viewfinder for a quarter of a second each time. It waits; the
  // next heartbeat after the camera closes brings everything.
  if (document.getElementById('cameraOverlay')?.classList.contains('hidden') === false) { quietly('  not fetching: the camera is open'); return; }
  // NOT WHILE A HAND IS ON THE PAGE (#371).
  //
  // Fetching is what rebuilds the page, and rebuilding the page in 3x2 throws
  // away the scribble layer somebody may be drawing on. Two earlier attempts
  // held back the REDRAW and both tore the screen — the layer ended up not
  // rebuilt at all, or rebuilt from notes taken before the person had finished.
  //
  // Holding back the FETCH costs nothing: the work is still on the server, the
  // heartbeat comes round every few seconds, and it lands the moment the hand
  // is off. Roman's rule, and the right one.
  // NOT WHILE YOU ARE WORKING IN A SHOOTING ORDER (#380).
  //
  // Roman: "when you are working in a shooting order there is no reason for you
  // to pull. If the other device changes something, we call for the changes once
  // the shooting order is finished. It's a one man's app and nobody should be
  // changing frames or needs at the same time."
  //
  // Same shape as the hand on the page (#371): the work is still on the server
  // and nothing is lost, it simply waits until the order is closed — which asks
  // for it straight away, see closeSortMode.
  // NOT SWITCHED ON. Roman's rule is right — a device working in a shooting
  // order has no reason to fetch, and should catch up when the order closes.
  // Holding the fetching works; the catching-up does not. Closing the order
  // asks for the waiting work and it never arrives, forced or not, so the
  // device would sit stale until something else happened to trigger a fetch.
  // Worse than not holding it at all.
  //
  // Whoever picks this up: closeSortMode calls pullNow(), which forces
  // tryPullFromCloud. Find out which of the guards above turns it away, or
  // whether it runs and finds nothing.
  //
  //   if (!force && state().sortEditingId) { ...return; }
  if (!force && handIsBusy()) {
    if (Date.now() - _lastHandBusyTrace > 5000) {
      _lastHandBusyTrace = Date.now();
      trace('  not fetching while somebody is drawing');
    }
    return;
  }
  if (!force && isPushInFlight()) { quietly('  not fetching: a push is running'); return; }
  if (!force && Date.now() - lastPullAt < PULL_COOLDOWN_MS) return;
  if (!isLoggedIn()) { if (force) trace('  pull skipped: not signed in'); return; }
  const cp = getCurrentProject();
  if (!cp.projectId) { if (force) trace('  pull skipped: no project open'); return; }

  // Never pull on top of work the server has not taken yet. Try to send it
  // first; if that cannot get through, skip the pull entirely rather than
  // letting the older cloud copy replace it.
  // Not on the forced path: the push just ran, and the frame being decided is
  // exactly the one the server refused — waiting for it to send is a deadlock.
  //
  // This used to ask about FRAMES only. A change to the project's settings —
  // a group, a sort order, a needs category, the setup palette — touches no
  // frame, so the answer was "nothing pending" and the pull went ahead and
  // replaced those settings with the server's. Unsent work, wiped without a
  // word. Settings now count as pending work too.
  // Unsent FRAMES hold a pull back. Unsent settings do not (#305) — see
  // pullIsHeldBack in sessionRules for why holding them back protected nothing
  // and deadlocked a reloaded device.
  if (!force && getDirtyFrameIds().size > 0) {
    await flushSyncNow(true);      // asked by the fetch — not refused by its flag (#496)
    if (getDirtyFrameIds().size > 0) {
      // Say it once, not once per attempt. A stuck push retries hard enough to
      // write this line hundreds of times a second and bury everything else.
      if (Date.now() - _lastHeldBackTrace > 5000) {
        _lastHeldBackTrace = Date.now();
        trace('  pull held back: local work is not on the server yet');
      }
      return;
    }
  }

  pullInFlight = true;
  setPullInFlight(true);
  lastPullAt = Date.now();
  try {
    // Ask for everything, or only for what has changed since we last heard —
    // and fold the answer into what we already hold, so the rest of this
    // function always works on a whole project (#280).
    const asDelta = deltaIsSafe(cp.projectId);
    const raw = await api.get<CloudProjectTree>(
      `/projects/${encodeURIComponent(cp.projectId)}/sync${asDelta ? `?since=${_heardAt}` : ''}`,
      getToken(),
    );

    // IS THIS STILL THE PROJECT WE ASKED FOR? (#425)
    //
    // A pull decides which project it is for once, at the top, and then waits
    // on the network. Somebody can open another project during that wait — an
    // ordinary thing to do, since a pull runs every few seconds — and nothing
    // stopped this one carrying on. It would then rebuild the storyboard from
    // the OLD project's answer, on top of the new one, and finish by marking
    // the new project as saved under the old one's id.
    //
    // That is the same shape as the fault that put one project's frames into
    // another (#417). The answer belongs to a project nobody is looking at any
    // more: drop it. The heartbeat brings the right one along in a moment.
    // …and an answer that comes back after a project was opened meanwhile (or
    // while one is still being opened) is for a screen that is no longer there.
    if (isProjectSwitchInFlight() || projectSwitchCount() !== switchesAtStart) {
      trace(`  answer came back while another project was being opened (it was for ${cp.projectId.slice(0, 6)}) — dropped`);
      return;
    }
    const nowIn = getCurrentProject().projectId;
    if (nowIn !== cp.projectId) {
      trace(`  answer was for another project (${cp.projectId.slice(0, 6)}`
        + ` — we are in ${nowIn?.slice(0, 6) ?? 'none'}) — dropped`);
      return;
    }

    // The server answered for this project, so it is plainly not deleted. If we
    // had written it off, that is over — it can have been recovered from the
    // project list, and a later deletion has to be able to ask again (#468).
    noteTheProjectIsAlive(cp.projectId);

    let tree = raw;
    // Frames the answer did not mention. Their copy on this device is kept
    // exactly as it is — nothing about them is re-read or re-mapped (#285).
    let untouched: ReadonlySet<string> | undefined;
    if (asDelta && raw.full === false) {
      // deltaIsSafe guarantees the held copy is here; a delta is never asked for
      // without it (#306).
      const held = _heldTree as unknown as MergeableTree;
      const folded = mergeDelta(held, raw as unknown as MergeableTree);
      const refusal = lastMergeRefusal();
      if (refusal) {
        // The fold would have lost something. Do not show it; ask for the whole
        // project next time instead of folding onto ground we do not trust.
        trace(`  REFUSED a delta: ${refusal}`);
        forgetHeldTree();
        return;
      }
      untouched = untouchedByDelta(folded, raw as unknown as MergeableTree);
      tree = folded as unknown as CloudProjectTree;
    }
    if (asDelta && raw.full === false) {
      const changed = raw.frames.length + raw.versions.length + (raw.settings?.length ?? 0) + (raw.deletions?.length ?? 0)
        + (raw.images?.length ?? 0) + (raw.drawings?.length ?? 0);
      if (changed > 0) trace(`  asked for changes only: ${changed} row(s) instead of the whole project`);

      // AN EMPTY ANSWER IS NOT WORTH REDRAWING THE SCREEN FOR (#349).
      //
      // The answer brought nothing — no frame, no version, no picture, no
      // setting, no deletion. Applying it means rebuilding the whole storyboard
      // and redrawing the page, which tears down whatever the user has on top of
      // it: an expanded card, a photograph they just took, the story-flow view.
      //
      // Roman's iPad was doing this every few seconds, so nothing he opened
      // stayed open. Every one of those pulls said "untouched by the answer: 11"
      // — it had been handed nothing at all and redrew everything anyway.
      //
      // Take the new watermark, so the device counts as up to date and stops
      // asking, and leave the screen alone.
      if (changed === 0) {
        trace('  nothing new — leaving the screen alone');
        holdTree(cp.projectId, tree, true);
        takenFromServerAt = tree.project.updated_at;
        lastKnownUpdatedAt = tree.project.updated_at;
        saveSoonForTheMark();
        return;
      }
      // MY OWN PUSH, COMING BACK (A1, 9 Nov). Pushing is not hearing (#320),
      // so the pull after a push asks "since I last heard" and is handed the
      // rows that push wrote — and applied them: the storyboard rebuilt, every
      // card redrawn, for rows this device already stands on. On the phone
      // that redraw is what made the page busy after the shutter, so the
      // picture's move to its card started late. If every row is the row
      // held (the push reply) and every tombstone is known, there is nothing
      // to show: take the watermark, leave the screen alone.
      if (_heldTree && deltaAlreadyHeld(_heldTree as unknown as MergeableTree, raw as unknown as MergeableTree, _lastSent)) {
        trace(`  ${changed} row(s), all of them what this device already holds (its own push) — leaving the screen alone`);
        holdTree(cp.projectId, tree, true);
        takenFromServerAt = tree.project.updated_at;
        lastKnownUpdatedAt = tree.project.updated_at;
        saveSoonForTheMark();
        return;
      }
    }
    holdTree(cp.projectId, tree, true);      // a real pull — the mark may move
    _lastSent = null;                        // and the last push is no longer "mine alone" (A1)
    const remoteUpdatedAt = tree.project.updated_at;
    // What I last TOOK, not what I last said (#299).
    const localUpdatedAt = takenFromServerAt ?? 0;

    if (force && remoteUpdatedAt <= localUpdatedAt) {
      trace(`  pull found nothing newer (remote ${remoteUpdatedAt} vs local ${localUpdatedAt})`);
    }
    if (remoteUpdatedAt > localUpdatedAt) {
      const remoteDeviceId = tree.project.last_device_id;
      const remoteDeviceName = tree.project.last_device_name || 'another device';
      const localDeviceId = getDeviceId();

      // The "it was my own push, nothing to fetch" shortcut used to live here
      // and is gone (#299). Being the last device to write says nothing about
      // what the server was holding BEFORE that write — which is precisely the
      // work this device had not taken yet.
      void remoteDeviceId; void localDeviceId;

      trace(`pull: remote is newer (${remoteDeviceName})`);
      // Different device has newer data — smart per-frame merge:
      //  - Frames only edited locally → keep local
      //  - Frames only edited on cloud → take cloud
      //  - Same frame edited on BOTH → show side-by-side picker
      // Ask the fingerprints, not the reference tracker — see framesNeedingPush.
      const dirtyIds: ReadonlySet<string> = framesNeedingPush();
      const hasDirtyFrames = dirtyIds.size > 0;
      trace(`  local frames not yet on the server: ${dirtyIds.size}`);

      // THE BAR ONLY WHEN THERE IS SOMETHING TO WAIT FOR (#290).
      //
      // It used to appear the moment a pull began — before anything was known
      // about how much work it was. Since a pull now brings a handful of rows
      // and finishes instantly, and a device pulls its own change back after
      // every photo, that was a white panel flashing over the work all day.
      //
      // So: nothing is shown until something actually takes time — pictures to
      // fetch, or a question to ask. `showBar` is called at those points; a pull
      // that has neither passes silently.
      const progressEl = document.getElementById('progressOverlay');
      const progressBar = document.getElementById('progressBar') as HTMLElement | null;
      const progressLabel = document.getElementById('progressLabel') as HTMLElement | null;
      let barShown = false;
      const showBar = (label: string) => {
        if (!barShown) {
          barShown = true;
          if (progressEl) progressEl.classList.remove('hidden');
        }
        if (progressLabel) progressLabel.textContent = label;
      };
      const syncingLabel = hasDirtyFrames
        ? `Merging changes from ${remoteDeviceName}…`
        : `Syncing from ${remoteDeviceName}…`;
      if (progressBar) progressBar.style.width = '10%';

      // ---------------------------------------------------------------
      // Which unsent frames are protected from this pull, and which are out
      // of date and should take the server's copy (#307)
      // ---------------------------------------------------------------
      let keepLocalIds: ReadonlySet<string> | undefined;
      /** Frames this device has decided to take from the other side. Nothing
       *  further down may protect them again (#310). */
      const givenUp = new Set<string>();
      // Frames the answer left out are kept exactly as they are here (#283).

      if (hasDirtyFrames) {
        if (progressBar) progressBar.style.width = '20%';

        // WHICH OF MY UNSENT FRAMES DO I KEEP? (#307)
        //
        // A pull rebuilds the storyboard from the answer, so a frame with unsent
        // work here has to be protected from being overwritten — unless the
        // other device changed it LATER, in which case ours is simply out of
        // date and theirs is the one to show.
        //
        // This used to ask the user: any dirty frame whose cloud picture
        // differed put up a picker with two thumbnails. That was a second picker
        // living in the app, on top of the one the server used to raise, and it
        // outlived it — the server stopped asking in #303 and this one carried
        // on. A main frame settles by TIME now, and this is the same rule
        // applied here: compare when each side was changed and take the later.
        //
        // No modal, no choosing in the dark, and the two devices end up showing
        // the same thing — which is the whole point.
        // WHEN THEY CHANGED IT — never when it ARRIVED (#310).
        //
        // `updated_at` is the moment the server wrote the row, which is the time
        // of the CONNECTION, not of the edit. Comparing my edit time against
        // their arrival time makes every frame on the server look freshly
        // changed, so a device coming back from offline gives up work on frames
        // nobody else ever touched. A note made on a plane, discarded by a
        // desktop that had merely pushed something else.
        //
        // No content time means we do not know when they changed it — and a copy
        // that knows beats one that does not, exactly as the server decides it.
        const cloudChangedAt = new Map<string, number>();
        for (const cf of tree.frames) {
          if (cf.content_changed_at != null) cloudChangedAt.set(cf.id, cf.content_changed_at);
        }

        // WORK DONE A MOMENT AGO HAS A TIME: NOW (18 Nov, run 793, test 45 — a photo lost).
        // A change gets its time when the next save looks at the project. A fetch that is
        // applied BEFORE that look found the shot "changed, age unknown", and "a copy that
        // knows when it changed beats one that does not" gave the shot to the server's
        // copy: a photo that had landed half a second earlier was taken off its card (the
        // log: "camera: landed on the card (shot 1, ver 1)" → "pull: remote is newer" →
        // "1 frame(s) changed later elsewhere — taking theirs"). So the look is taken
        // here, before anything is judged: whatever differs from what was last noted was
        // changed by now at the latest, and says so.
        stampChangedContent(cp.projectId);

        const keepMine = new Set<string>();
        const takeTheirs: string[] = [];
        for (const sfId of dirtyIds) {
          // THE SHOT'S OWN TIME, NOT ITS VERSIONS' (#514, run 233). This took the
          // latest time of the shot OR any of its versions — so a drawing made
          // here on ANGLE v1 made "mine newer" and the whole shot stayed local,
          // throwing away the text the other device had written under it. The
          // shot's record and each version are judged apart now; the versions
          // are merged one by one below, whichever way this goes.
          const mine = frameChangedAt(sfId);            // undefined = age unknown
          const theirs = cloudChangedAt.get(sfId);
          // Nothing on the server for it, or we cannot tell when theirs changed:
          // keep ours. Unsent work is never dropped on a guess.
          if (whoseFrameWins(mine, theirs) === 'mine') keepMine.add(sfId);
          else takeTheirs.push(sfId);
        }
        if (takeTheirs.length > 0) {
          trace(`  ${takeTheirs.length} frame(s) changed later elsewhere — taking theirs`);
          for (const id of takeTheirs) { dropDirtyFrame(id); givenUp.add(id); }
        }
        keepLocalIds = keepMine;
      }

      // ---------------------------------------------------------------
      // NOTHING VANISHES (#283)
      //
      // The rebuild below takes this answer as the truth, so a frame missing
      // from it comes off the screen — and off the device at the next save.
      //
      // A frame may only disappear because something deleted it and SAID SO.
      // If the answer is missing a frame nothing deleted, that frame is put
      // back into the answer and marked keep-local, so this device's copy of it
      // survives untouched. Everything else in the answer still applies: new
      // frames from the other device still arrive, changes still land. Refusing
      // the whole answer would have thrown away good work to protect the rest.
      //
      // This is checked on EVERY pull, whole or delta. The wipes that cost days
      // came through whole pulls.
      // ---------------------------------------------------------------
      let rescued = new Set<string>();
      {
        const here = state().frames;
        const onScreen = here.map((f) => f.serverFrameId).filter(Boolean) as string[];
        const verdict = answerIsSafeToApply(
          onScreen,
          tree.frames.map((f) => f.id),
          (tree.deletions ?? []).filter((d) => d.entity_type === 'frame').map((d) => d.entity_id),
        );
        if (!verdict.safe) {
          trace(`  KEEPING ${verdict.missing.length} frame(s) the answer left out and nothing deleted`);
          trace(`  kept: ${verdict.missing.slice(0, 6).join(', ')}`);
          console.warn('[sync] answer was missing frames nothing deleted — keeping them', verdict.missing);
          rescued = new Set(verdict.missing);
          const stripId = tree.strips[0]?.id ?? '';
          for (const id of verdict.missing) {
            const local = here.find((f) => f.serverFrameId === id);
            if (!local) continue;
            // A place-holder row, just enough for the rebuild to walk past it.
            // Its content is never read: keep-local means this device's own copy
            // of the frame is the one that is kept.
            tree.frames.push({
              id, strip_id: stripId, label: local.label ?? '', sort_order: here.indexOf(local),
              crop_w: local.cropW ?? null, crop_h: local.cropH ?? null,
              text_content: null, table_data: null, version_label: null, strip_labels: null,
              hidden: 0, note: null, scribbles: null, updated_at: 0, content_changed_at: null,
            } as unknown as CloudProjectTree['frames'][number]);
          }
          // Whatever we were standing on was wrong. Ask for the whole project
          // next time rather than folding onto bad ground.
          forgetHeldTree();
        }
      }

      // Frames to keep exactly as this device has them:
      //   - rescued: the answer left them out and nothing deleted them (#283).
      //     They are not on the server, so they still need sending.
      //   - untouched: the delta simply did not mention them (#285). They match
      //     the server already — sending them again would undo the whole point.
      // ...EXCEPT ANYTHING ALREADY GIVEN UP (#310).
      //
      // A frame this device decided to take from the other side must not be put
      // back into the protected set two lines later. "The answer did not mention
      // it" means "it matches the server" — which is exactly what is NOT true of
      // a frame we have just lost, and the reason the two devices could sit
      // there for ever showing different storyboards, both convinced they were
      // finished. The decision made above is final; nothing below may quietly
      // reverse it.
      const keepAsIs = new Set(
        [...(untouched ?? []), ...rescued].filter((id) => !givenUp.has(id)));
      if (keepAsIs.size > 0) {
        keepLocalIds = new Set([...(keepLocalIds ?? []), ...keepAsIs]);
      }
      // WHY EACH FRAME IS BEING KEPT (#310).
      //
      // Three different pieces of code add to this set, and the last one wins by
      // accident rather than by decision. That is how a device can say "taking
      // theirs" and then protect its own copy in the next breath — and the two
      // devices end up showing different storyboards, both convinced they are
      // finished. Say which set each frame came from, or this is unarguable.
      if ((keepLocalIds?.size ?? 0) > 0) {
        trace(`  keeping ${keepLocalIds!.size} frame(s) local — `
          + `mine(newer): ${[...(keepLocalIds ?? [])].filter((id) => !keepAsIs.has(id)).length}, `
          + `untouched by the answer: ${untouched?.size ?? 0}, `
          + `rescued (answer left them out): ${rescued.size}`);
      }

      // WHERE THE USER IS STANDING (#288).
      //
      // Applying a project rebuilds the screen and drops the view back to the
      // default. That is right when a project is opened and wrong every other
      // time: take a photo in a strip, the device pushes, pulls its own change
      // back a second later, and throws you into 3x2. The restore path has
      // remembered this for a while; the pull never did.
      const viewBefore = {
        currentViewMode: state().currentViewMode,
        activeStrips: [...state().activeStrips],
        notesStripVisible: state().notesStripVisible,
        needsStripVisible: state().needsStripVisible,
        activeGroupId: state().activeGroupId,
        centerFid: state().centerFid,
      };

      // A PULL DOES NOT CLOSE THE SHOOTING ORDER YOU ARE IN (#357).
      //
      // This used to close it before rebuilding. Being thrown out of an order
      // leaves 3x2 underneath, so anything that made a change while you were in
      // one — naming a break, moving a break, making a group — pushed, pulled,
      // and dropped you into 3x2. Roman reported it three times in three
      // different words, and it is the same one mistake as the rest of this
      // week: the pull rebuilding the SCREEN along with the PROJECT.
      //
      // The order does need REDRAWING afterwards, because the frames it lists
      // are new objects after a rebuild. That happens below, once the project is
      // in place. The five other places that close it — opening another project,
      // logging out, deleting the account, starting a new one, restoring a
      // snapshot — are untouched: those really do replace the project.
      // GIVE WHAT THIS DEVICE HOLDS ITS TIME BEFORE ANYTHING ARRIVING IS
      // JUDGED AGAINST IT (#510). A settings change made since the last stamp
      // — the autosave has not run, no push has started — had no time at all,
      // so an arriving row at the OLD time was "not older than what I hold"
      // and painted over it. Run 207: three strips renamed in a moment, the
      // second and third were undone by the reply to the first. Stamped now,
      // the local change is later than anything the server can send back.
      stampChangedSettings(cp.projectId);
      // System action: all setState calls inside are NOT user changes
      beginSystemAction();
      try {
        // The first picture that needs fetching is what makes a pull worth
        // showing a bar for (#290).
        // AN OPEN PROJECT WAITS FOR NOTHING (16 Nov, Roman). A fetch that brought
        // pictures threw a black curtain over the work — "Loading image 3 of 5…"
        // — and held everything until the last one was in. Now the fetch does
        // what an opening does since 13 Nov: the shots at once, the pictures
        // behind them in the background, previews standing in, and the thin bar
        // at the bottom counting — "Loading pictures 3 / 5". No curtain.
        //
        // (And it is the SAFER way round: the wait for the pictures sat inside
        // the system action, where a change is taken for the app's own. Behind
        // a curtain nobody could make one; without it, nothing may wait here.)
        if (keepLocalIds && keepLocalIds.size > 0) {
          // Per-frame merge: keep selected local frames, take cloud for the rest
          if (progressBar) progressBar.style.width = '70%';
          storeWasRebuilt = true;
          await applyCloudTreeToStore(tree, keepLocalIds, undefined, { picturesInBackground: true, theCallerDraws: true });
          if (progressBar) progressBar.style.width = '90%';
          // Only worth telling the user about frames kept because they had work
          // of their own. Frames kept merely because the answer did not mention
          // them are the normal case now — saying "kept 44 local frames" after
          // every pull would be noise, and untrue in spirit (#290).
          // NO POPUP FOR A SYNC DOING ITS JOB (#348).
          //
          // This said "Synced — kept 2 local frames" every time a pull kept
          // work of yours. Fine when a pull was a rare event; since #320 made a
          // pull follow every push it became a message every few seconds, on
          // top of the screen you were working on. Roman: "it shows constantly
          // modals of things being synced... we eliminated these modals
          // already".
          //
          // Keeping your work is the normal case and the whole point. It is not
          // news. It goes to the log, where it can be read when it matters.
          const keptWithWork = [...keepLocalIds].filter((id) => !untouched?.has(id)).length;
          if (keptWithWork > 0) {
            trace(`  kept ${keptWithWork} frame(s) of your own work through this pull`);
          }
        } else {
          // No local changes (or user chose cloud for everything) — take cloud fully
          if (progressBar) progressBar.style.width = '40%';
          storeWasRebuilt = true;
          await applyCloudTreeToStore(tree, undefined, undefined, { picturesInBackground: true, theCallerDraws: true });
          if (progressBar) progressBar.style.width = '90%';
        }
        // renderAll calls setState — keep it inside the system action so it
        // does not mark dirty and trigger a push of stale data.
        //
        // A SYNC DOES NOT CHOOSE YOUR VIEW (#342).
        //
        // autoPhoneMainView used to run here too. It is the "what should this
        // project open in" rule — iPhone portrait goes to MAIN, a fitting goes
        // to LOOKS, and a landscape project goes to 3x2 — and it is right when
        // you OPEN a project. Running it on every pull meant a sync marched you
        // back to 3x2 no matter where you were or what you had open.
        //
        // It was always wrong; it was merely rare, because a pull used to
        // happen seldom. #320 made a pull follow every push, and then it was
        // constant. Opening a project still sets the view — that call is
        // elsewhere and stays.
        //
        // ONE FETCH, ONE REDRAW (16 Nov). Roman's iPad, 12:21:36–38: one fetch
        // drew all 28 shots of WF 7 three times — 922 + 679 + 675 ms, 2.3 s in
        // which nothing answered. Once inside the rebuild, once here, and once
        // more a few lines down, after the view was put back. The one that
        // counts is the last: it shows the project as it now is, in the view
        // the person was in. So the redraw that stood here is gone, the view
        // is put back first, and THEN everything is drawn — once, and still
        // inside the system action.

      // Put the user back where they were (#288). A group or frame the answer
      // no longer contains is simply skipped.
      //
      // Wrapped, because this is decoration and what follows is not: marking
      // frames as synced, recording what the server holds, sending what is
      // still outstanding. If restoring a view ever threw, all of that would be
      // skipped and the device would go quiet — the worst possible trade for a
      // cosmetic feature.
      try {
        const after = state();
        const groupStillThere = viewBefore.activeGroupId !== null
          && after.groups.some((g) => g.id === viewBefore.activeGroupId);
        useStore.setState({
          currentViewMode: viewBefore.currentViewMode,
          activeStrips: viewBefore.activeStrips,
          notesStripVisible: viewBefore.notesStripVisible,
          needsStripVisible: viewBefore.needsStripVisible,
          activeGroupId: groupStillThere ? viewBefore.activeGroupId : null,
        } as never);
        (window as any).__fh_renderWhy = 'fetch: the view put back';
        (window as any).__fh_renderAll?.();
        // The shooting order you are in stays open, and is redrawn with the
        // frames as they now are (#357).
        refreshOpenSortView();
        // After the rebuild, not before — otherwise the render has the last
        // word and drops the user into the default view anyway.
        //
        // ONLY IF IT ACTUALLY MOVED (#347). setViewMode does more than set a
        // mode: it collapses an expanded card and tears down the scribble
        // layer, because those belong to the view being left. Calling it on
        // every pull with the SAME mode therefore closed whatever the user had
        // open — expand a card in 3x2, wait for a sync, and you were back at
        // the plain grid. Which is exactly what Roman kept describing.
        if (state().currentViewMode !== viewBefore.currentViewMode) {
          setViewMode(viewBefore.currentViewMode);
        }
        // THE PULL NO LONGER TOUCHES THE PAGE POSITION AT ALL (#363).
        //
        // It used to put you "back" by centring the frame nearest the middle,
        // which moved the page every time. Then I made it restore the exact
        // position instead — and it still moved, because by then the redraw had
        // already kept the position itself, and the two were fighting: the
        // redraw held it at 616 and this shoved it to 471.
        //
        // A redraw that keeps your place needs no help. Nothing here.
      } catch (e) {
        console.warn('[sync] could not restore the view after a pull', e);
        trace('  could not put the view back — carrying on');
        // (the redraw must not be lost with it: the store was rebuilt)
        try { (window as any).__fh_renderWhy = 'fetch: the view could not be put back'; (window as any).__fh_renderAll?.(); } catch { /* said above */ }
      }
      } finally {
        endSystemAction();
      }

      lastKnownUpdatedAt = remoteUpdatedAt;
      takenFromServerAt = remoteUpdatedAt;      // TAKEN — the only thing that counts (#299)
      saveSoonForTheMark();
      markSaved(cp.projectId!);

      // The store now matches the server for every frame EXCEPT the ones the
      // merge deliberately kept local — those are still unsent. Recording them
      // as matching told the app its own work was already in the cloud, so it
      // never pushed them: no conflict, no picker, and the two devices quietly
      // diverged. Keep them marked as outstanding.
      //
      // "UNTOUCHED BY THE ANSWER" IS NOT "UNCHANGED HERE" (#521, night run 285,
      // part 4 with the lock off). The iPad tagged a picture: copies made on
      // shots 1 and 2, and a second later a sync arrived that did not mention
      // those shots. They were kept as untouched, recorded as matching the
      // server, and the push sent shot 4 alone — the copies never went. So,
      // BEFORE recording, every kept shot the answer left alone is compared
      // with what the server was last given; one that differs is local work.
      const changedHere = new Set<string>();
      {
        const now = state();
        now.frames.forEach((f, i) => {
          if (!f.serverFrameId || !untouched?.has(f.serverFrameId)) return;
          const was = _lastPushedFingerprints.get(f.serverFrameId);
          if (was !== undefined && was !== frameFingerprint(f, i, now)) changedHere.add(f.serverFrameId);
        });
      }
      adoptFingerprintsFromStore();
      // Only the frames that really are unsent get marked as outstanding. A
      // frame kept because the delta did not mention it MATCHES the server —
      // marking it would push the whole project back up on every pull and undo
      // the saving entirely (#285) — unless it was changed here meanwhile.
      // …AND A SHOT THAT WAS WAITING TO GO UP BEFORE THIS FETCH, WHICH THE ANSWER
      // DID NOT MENTION, IS STILL WAITING (13 Dec, run 941, the same part 4: the
      // iPad's copies on shots 1 and 2 never went up, and no "changed here" line
      // was written — the comparison above found nothing, for a reason the log
      // does not give). It needs no comparison: it was unsent when the fetch
      // began ("local frames not yet on the server: 3") and the server said
      // nothing about it, so nothing has changed that. Only shots that were
      // already waiting — a clean shot is never sent because of this (#285).
      const waitingBefore = [...dirtyIds].filter((id) => !!untouched?.has(id) && !changedHere.has(id) && (keepLocalIds?.has(id) ?? false));
      if (waitingBefore.length > 0) {
        trace(`  ${waitingBefore.length} shot(s) were waiting to go up before this fetch and the answer did not mention them — still to send (${waitingBefore.map((id) => `${id.slice(0, 6)}: ${_lastPushedFingerprints.has(id) ? 'its record said unchanged' : 'no record of it'}`).join(', ')})`);
        for (const id of waitingBefore) changedHere.add(id);
      }
      const stillToSend = [...(keepLocalIds ?? [])].filter((id) => !untouched?.has(id) || changedHere.has(id));
      if (changedHere.size > 0) trace(`  ${changedHere.size} kept shot(s) changed here since the last push — still to send`);
      // ...AND A SHOT WHOSE RECORD WENT TO THE SERVER'S COPY BUT WHICH STILL
      // HOLDS A VERSION THE SERVER HAS NOT GOT (#533, run 312): a picture
      // refused for storage a second before the pull. Its shot was "taken
      // theirs", the version rightly kept — and then recorded as matching.
      for (const id of _framesWithKeptVersions) if (!stillToSend.includes(id)) stillToSend.push(id);
      if (_framesWithKeptVersions.size > 0) trace(`  ${_framesWithKeptVersions.size} shot(s) hold a version the server has not got — still to send`);
      if (stillToSend.length > 0) {
        for (const id of stillToSend) forgetPushedFingerprint(id);
        trace(`  ${stillToSend.length} kept-local frame(s) still to send`);
      }

      clearDirtyState(); // Pull is not a user change — prevent stale push
      // ...BUT THE KEPT-LOCAL FRAMES ARE (#516, run 253). The push asked for
      // above used to be scheduled BEFORE this line cleared the flag, so it
      // arrived, found nothing marked, and left without a word — and a tag
      // put on a version a second before a pull sat on the desktop until some
      // unrelated edit carried it. Mark after clearing, then send.
      if (stillToSend.length > 0) {
        markSomethingToSend();
        setTimeout(() => void flushSyncNow(), 400);
      }
      // ...but a SETTINGS change this device is still holding is a user change,
      // and clearing the flag above was leaving it with nothing to carry it
      // (#324). A frame keeps its own record of being unsent; a shooting order,
      // a group, a renamed category has none — so the break rescued a moment
      // ago by #323 survived the pull and then sat on screen for ever, on this
      // device only, waiting for some unrelated edit to take it along.
      if (settingsNeedPush()) {
        trace('  settings still unsent — will send them');
        markSomethingToSend();
        // AND SEND THEM (#509). The mark alone raised the flag and left it
        // there: nothing after a pull starts a push by itself, so a break
        // added in the same breath as reconnecting sat unsent on this device
        // until some unrelated edit took it along (test 07, red since the
        // touch-and-catch-up rule). The frames branch above already does this.
        setTimeout(() => void flushSyncNow(), 400);
      }
      if (progressBar) progressBar.style.width = '100%';
      setTimeout(() => {
        if (progressEl) progressEl.classList.add('hidden');
        // Show incomplete overlay AFTER progress bar is gone
        if (isPullIncomplete()) showIncompleteLoadOverlay();
        else hideIncompleteLoadOverlay();
      }, 300);
    }
  } catch (e) {
    // NEVER SILENT AGAIN (#306).
    //
    // This used to swallow everything. A pull that threw half way through left
    // the device having cleared what it knew about the server and never
    // recorded it again — so its next push sent every frame with no change
    // times, and the server refused most of them. From the outside it looked
    // like a rule misbehaving. From in here it was invisible.
    // WHAT KIND OF FAILURE, IN WORDS (#308).
    //
    // The first version of this only knew how to describe a real Error, so
    // everything the api throws — a plain object with a status and a code —
    // printed as "[object Object]". Two of those in a log, and we are back to
    // guessing.
    //
    // And most of them are not failures at all: a pull that runs as the wifi
    // drops has nothing wrong with it. Say so quietly, and keep FAILED for
    // things that deserve the word.
    const api_err = e as { status?: number; code?: string; message?: string };
    const offline = api_err?.status === 0 || api_err?.code === 'network' || !navigator.onLine;
    const msg = e instanceof Error
      ? `${e.name}: ${e.message}`
      : api_err?.code || api_err?.message
        ? `${api_err.code ?? 'error'} ${api_err.status ?? ''} — ${api_err.message ?? ''}`.trim()
        : JSON.stringify(e)?.slice(0, 200) ?? String(e);
    if (offline) {
      trace('  pull stopped — no connection. Nothing lost, it will ask again.');
    } else {
      console.error('[sync] pull failed', e);
      trace(`  PULL FAILED — ${msg}`);
    }
    // THE PULL HAS TO ASK TOO (#467). Only the PUSH used to notice a deleted
    // project, and a push needs unsent work. Come back to an open project two
    // hours later with nothing to send, and the pull failed quietly on every
    // focus and never said why. The pull is usually the FIRST thing to reach
    // the server, so it is the first to find out.
    // THE ANSWER BELONGS TO THE PROJECT THAT ASKED (#469).
    //
    // The audit found this and it was reachable by ordinary use: delete a
    // project, then open another one from the same list before the answer
    // lands. The catch read `getCurrentProject()` — the project you had JUST
    // opened — and accused THAT one of being deleted.
    //
    // It is the #417/#425 shape again: a pull decides which project it is for
    // at the top, then waits on the network, and somebody opens another one
    // during the wait. The success path twenty lines above has exactly this
    // guard. The failure path did not.
    if (whatWentWrong(api_err?.status, api_err?.code) === 'gone') {
      const askedFor = cp.projectId;
      const nowIn = getCurrentProject().projectId;
      if (nowIn !== askedFor) {
        trace(`  a deleted-project answer for ${askedFor?.slice(0, 6)}`
          + ` — we are in ${nowIn?.slice(0, 6) ?? 'none'} now, so it is dropped`);
      } else if (askedFor) {
        noteTheProjectIsGone(askedFor, goneForGood(api_err?.status, api_err?.code));
      }
    }
    // What the device knows about the server was cleared on the way in. Put it
    // back from what is on screen, or the next push resends the whole project.
    //
    // ONLY IF THE STORE WAS ACTUALLY REBUILT (#325). This ran for ANY failure,
    // including one that happened before the store was touched at all — a
    // timeout, a dropped connection. It then recorded every frame on screen as
    // already matching the server, INCLUDING ones holding work that had never
    // been sent. The next push found nothing to do and called itself a success,
    // the unsent list was cleared, and a drawing made just before the signal
    // went was never uploaded — and was written over by the next pull.
    //
    // Nothing was cleared on the way in unless the rebuild began, so there is
    // nothing to put back unless it did.
    if (storeWasRebuilt) {
      try { adoptFingerprintsFromStore(); } catch { /* nothing more to be done */ }
    }
    const pEl = document.getElementById('progressOverlay');
    if (pEl) pEl.classList.add('hidden');
  } finally {
    pullInFlight = false;
    setPullInFlight(false);
  }
}

/**
 * WHEN DID MY WORK ON THIS FRAME CHANGE — the frame AND its versions (#326).
 *
 * The app has two ideas of "this frame changed", and they are both right for
 * their own job. The unsent list counts a frame as changed if any of its
 * versions changed — a new LOOK, a drawing, a note on a version. The change
 * stamp deliberately does not: it is the frame's OWN content, because versions
 * carry stamps of their own.
 *
 * The pull was using the first to decide WHICH frames to judge and the second to
 * judge them. A frame dirty only because of a new version therefore had no time
 * at all, lost to anything the server could put a time on, and was handed over —
 * and the rebuild then made its versions afresh from the cloud, where the unsent
 * one by definition was not. The drawing went, silently.
 *
 * The answer is not to keep every frame whose age is unknown: an unstamped frame
 * kept here is pushed and, being unstamped on both sides, WINS — which quietly
 * overwrote the other device's writing. That was the first attempt and the suite
 * caught it.
 *
 * The answer is to ask the right question. My work on this frame is as new as
 * the newest thing I have done to it, whether that is the frame or one of its
 * looks.
 */
// myWorkChangedAt is gone (#514): a shot is judged by its own time, its versions by theirs.

/** Called after a successful save/load so we know what "current" means. */
function updateLastKnownTimestamp(ts: number): void {
  lastKnownUpdatedAt = ts;
}

// ---------------------------------------------------------------------------
// Bootstrap: load token, restore IDB, handle ?reset=token URL
// ---------------------------------------------------------------------------

export async function bootstrapAccountSystem(): Promise<void> {
  // 0. Register cloud sync and pull-on-focus.
  registerCloudSync(syncCurrentToServer);
  registerFingerprintBridge(exportPushedFingerprints, importPushedFingerprints);
  registerUnsentCheck(anyShotUnsent);   // (#521)
  registerTombstoneBridge(exportPendingTombstones);   // deleting is final (#327)
  registerHeardAtBridge(getHeardAt);
  // Ask iOS not to clear our storage after a week of not opening the app —
  // that would take offline projects with it.
  void requestDurableStorage();
  // Make sure the PDF engine is on the device before it is ever needed — but
  // only once the app is up and the device is idle. Loading the module is
  // itself heavy, so the WAIT has to happen before the import, not inside it.
  const warmPdfWhenIdle = () => {
    if (!navigator.onLine) return;
    const go = () => { void import('./pdf').then((m) => m.warmPdfEngine()); };
    const ric = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void })
      .requestIdleCallback;
    if (ric) ric(go, { timeout: 10_000 });
    else window.setTimeout(go, 5_000);
  };
  if (document.readyState === 'complete') warmPdfWhenIdle();
  else window.addEventListener('load', warmPdfWhenIdle, { once: true });
  window.addEventListener('online', warmPdfWhenIdle);
  // A project made offline has no cloud id, so it cannot be pushed — it has to
  // be created first. saveNow() does exactly that, then uploads.
  registerCreateAndSync(saveNow);
  registerProjectGone(askAboutTheDeletedProject);           // #465
  registerAfterSaved(() => lookForUnsentCopiesSoon());       // #523: other projects' unsent copies
  registerProjectAlive((pid) => _goneRegister.cameBack(pid));  // #468
  registerPullFn(tryPullFromCloud);
  registerConnectionWatch(watchForTheConnectionComingBack);   // #298
  startPullOnFocus();
  keepBoxesAboveTheKeyboard();                               // 13 Oct: the iPad keyboard no longer covers a box
  watchPencilTaps();                                         // 8 Dec: LOG ONLY — what becomes of a pencil tap (it presses nothing; see penTaps.ts)

  // 1. Validate any saved session.
  await loadCurrentUser();

  // 1b. UNSENT COPIES OF OTHER PROJECTS GO UP FIRST (#522, launch item 1).
  // Before anything is on screen, every copy filed on this device for a
  // project that could not be sent — worked on with no signal, then left for
  // another — is put in place with its memory, synced, and archived. The one
  // matching the project about to be restored below is left to the ordinary
  // retry, which handles the open project.
  // WHAT THE DEVICE HOLDS, SAID BEFORE ANY OF IT IS READ (12 Nov, Roman's phone:
  // the page started anew twelve times in nine seconds with a one-shot project
  // open). Every copy kept on the device is a whole project with its pictures,
  // and a start reads all of them. These lines are written to the device at
  // once, so a start that falls over names the step it fell in.
  try {
    const { pendingKeys, storageEstimate } = await import('./persistence');
    const keys = await pendingKeys();
    const est = await storageEstimate();
    const kind = (k: string) => (k.startsWith('archive:') ? 'safety copy of ' : 'unsent ') + k.replace(/^archive:/, '').replace(/:\d+$/, '').slice(0, 8);
    trace(`start: ${keys.length} whole-project cop${keys.length === 1 ? 'y' : 'ies'} kept on this device${keys.length ? ` — ${keys.map(kind).join(' · ')}` : ''}${est ? ` · device storage used: ${Math.round(est.usage / 1048576)} MB` : ''}`);
  } catch { /* the lines are a help, never a stop */ }
  trace('start: step 1 — the list of copies (a few words each, no copy is opened); unsent work of other projects goes up first');
  await uploadUnsentCopies('start');
  trace('start: step 2 — reading the open project from the device');

  // 2. Restore unsaved local project from IndexedDB if present.
  try {
    const snap = await loadSnapshot();
    trace(`start: step 2 done — ${snap ? `${snap.frames.length} shot(s)` : 'nothing saved'}`);
    if (snap && snap.frames.length > 0) {
      dismissNewProjectModal();
      beginSystemAction();
      try {
        adoptLocalProjectId(snap.localId);   // keep the same key across restarts
        adoptDirtyFrameIds(snap.dirtyFrameIds);  // protect them from the first pull
        adoptPushedFingerprints(snap.pushedFingerprints);  // no needless full push
        importSettingStamps(snap.settingStamps, snap.projectId ?? null);   // remember when settings changed — and whose
        importChangeStamps(snap.contentStamps, snap.projectId ?? null);    // ...and when frames/versions did — and whose (#523)
        adoptHeardAt(snap.heardAt);                // ...and when we last heard (#284)
        adoptPendingTombstones(snap.pendingTombstones);  // deleting is final (#327)
        applySnapshotToStore(snap);
        // An older snapshot has no settings stamps. Take the first look right
        // here (#264) rather than let the first save do it, or whatever the user
        // changes in the meantime is recorded as having always been that way and
        // can never travel.
        if (!snap.settingStamps || snap.settingStamps.length === 0) {
          // A save with no memory dates nothing as new (22 Sept): for a
          // project the server knows, every item is AGE UNKNOWN, so the
          // pull takes the server's word and nothing stale goes up. A
          // project never saved keeps the old seed — nothing to conflict with.
          if (snap.projectId) seedSettingsAgeUnknown(snap.projectId);
          else {
            seedSettings(null, snap.lastModified);
            trace('  settings memory: SEEDED FRESH (the save carried none; project not on the server)');
          }
        } else {
          trace(`  settings memory: restored, ${settingsMemorySummary()}`);
        }
        // ...and the same for the frames' own memory (#289). With stamps in the
        // snapshot there is nothing to seed — they say when each frame changed,
        // including changes made offline before the app was closed.
        if (!snap.contentStamps || Object.keys(snap.contentStamps).length === 0) {
          seedContentStamps(snap.projectId ?? null);
        }
        // MEMORY WRITTEN BY AN OLDER APP (#297). Anything this build knows about
        // that the saved memory has never heard of is written down as age
        // unknown — here, with the project in the store, and before the first
        // autosave can call it a change made just now.
        const unknownToMemory = reconcileRestoredSettings();
        if (unknownToMemory > 0) {
          trace(`  ${unknownToMemory} setting(s) unknown to the saved memory — recorded as age unknown, not as changed now`);
        }
        // renderAll + autoPhoneMainView call setState — keep them inside
        // the system action so their setState calls don't mark dirty.
        (window as any).__fh_renderAll?.();
        autoPhoneMainView();
      } finally {
        endSystemAction();
      }
      setCurrentProject({
        projectId: snap.projectId,
        name: snap.name,
        lastSavedAt: snap.projectId ? snap.lastModified : null,
      });
      // SAY WHICH PROJECT THIS IS (#291).
      //
      // Without a cloud id the app cannot push or pull anything — every attempt
      // skips silently, and the only visible sign is the "you'll need to save it
      // first" note, which reads like a nag rather than a diagnosis. Now it is
      // stated at every start, next to the frame count.
      trace(snap.projectId
        ? `project: ${snap.name ?? 'unnamed'} · cloud id ${snap.projectId.slice(0, 8)} · signed in: ${isLoggedIn() ? 'yes' : 'NO'}`
        : `project: ${snap.name ?? 'unnamed'} · NOT ON THE SERVER — nothing can sync until it is saved`);
      // A PROJECT WITHOUT A CLOUD ID WHOSE SHOTS THE CLOUD KNOWS (#523). This
      // is the state that made the doubled "uboot", and nothing had written
      // it down. Said here, at every start, so the next time it happens the
      // log shows when it began.
      if (!snap.projectId && serverKnowsTheseShots()) {
        trace(`  ...but ${_serverFrameTimes.size || _lastPushedFingerprints.size} of its shots are known to the cloud — this project has LOST its cloud id`);
      }
      clearDirtyState(); // IDB restore is not a user change
      // ...EXCEPT that a project not yet in the cloud is unsent by definition
      // (13 Oct, run 366): named, made offline, then the app restarted before
      // it went up — it sat on the device until somebody touched it, because
      // "there is work to send" lived only in memory. The same line the
      // stand-in restore has had since #529.
      if (!snap.projectId) markSomethingToSend();
      // A CAMERA SERIES THAT NEVER LANDED (18 Nov): shots taken with the camera open when
      // the app was closed are on this device with a note; with their project on the
      // screen again they are put on their card (actions.ts). Not in the system action
      // above: this IS the person's work, and it must be saved and sent.
      window.setTimeout(() => { void (window as never as { __fh_recoverCameraSeries?: () => Promise<void> }).__fh_recoverCameraSeries?.(); }, 800);

      // Kick off a cloud pull now that projectId is set.
      // The focus/visibility events fired before bootstrap set the projectId,
      // so the initial pull attempt bailed. Delay slightly so the UI settles
      // before we start network requests + image loading.
      if (snap.projectId && isLoggedIn()) {
        // WHAT THIS DEVICE STILL OWES THE SERVER GOES UP FIRST, AT ONCE (4 Dec):
        // work made offline, the app closed, opened again with signal — it used
        // to wait for the 40-second tick. See sendWhatTheStartOwes.
        void sendWhatTheStartOwes();
        setTimeout(() => void tryPullFromCloud(), 1_500);
      }
    }
  } catch (e) {
    console.warn('[accountFlow] IDB restore failed', e);
  }

  // UP MEANS UP, EVEN WITH A BOX IN FRONT (9 Oct). The "choose a new password"
  // box below waits for the person, and the start used to be called finished
  // only after it closed — so a device opened on a link out of a mail looked,
  // to anything watching, as though it had never come up at all.
  (window as any).__fh_booted = true;
  // (lazy loading: the app closed while pictures were still coming)
  window.setTimeout(() => bringMissingPictures('at the start'), 3_000);
  window.addEventListener('online', () => window.setTimeout(() => bringMissingPictures('the line is back'), 3_000));

  // 3a. Handle ?verify=token URLs (the link in the welcome mail, 9 Nov).
  const url = new URL(window.location.href);
  const verifyToken = url.searchParams.get('verify');
  if (verifyToken) {
    url.searchParams.delete('verify');
    window.history.replaceState({}, '', url.toString());
    await confirmEmailFromLink(verifyToken);
  }

  // 3. Handle ?reset=token URLs (from the password reset email).
  const resetToken = url.searchParams.get('reset');
  if (resetToken) {
    url.searchParams.delete('reset');
    window.history.replaceState({}, '', url.toString());
    const ok = await openResetModal(resetToken);
    // Signed in already (9 Oct) — so this no longer sends them to the sign-in
    // box for a password they have just chosen.
    if (ok) showToast('Your new password is set.');
  }

  // 4. If logged in and no current project, surface the project list.
  // Said out loud FIRST (#523): the simulator waits for this before it acts,
  // because the project list below can stay open for as long as it likes.
  if (isLoggedIn() && state().frames.length === 0) {
    dismissNewProjectModal();
    // Hide startup loading line before opening the (potentially long-lived) modal
    document.getElementById('startupLoadingLine')?.classList.add('hidden');
    await openProjectList();
  }
}

// Keep a convenient reference to the snapshot helper for places that need it
// without pulling persistence directly.
export { snapshotFromStore };
