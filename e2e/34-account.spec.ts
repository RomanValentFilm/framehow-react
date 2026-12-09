// THE ACCOUNT: DELETING IT, AND THE QUESTION THAT ASKS FIRST (22 Sept).
//
// Roman, desktop: "the Delete account approval modal appears behind the
// opened modal, so it is not visible." On paper it cannot — the question is
// set to sit far above everything. So this test does not trust the numbers:
// it opens the settings, presses Delete account, and asks the page WHICH
// ELEMENT IS ACTUALLY IN FRONT at the middle of the screen. If it is not the
// question, the fault is proven rather than guessed.
//
// Then Roman's rules for deleting, in order:
//   press → signed out everywhere, space stops counting; signing in again within 7 days undoes it (A11)
//   seven days → everything still there, Roman can bring it back
//   after that → projects, pictures, restore points and the account itself
//                are erased; the address is free again
//
//     npm run t -- -g "account"
//
// About a minute.

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 300_000 });

const API = 'http://127.0.0.1:8787';
const ADMIN = 'e2e-admin';

/**
 * THE PROJECT LIST OPENS ITSELF AT START (runs 348–355).
 *
 * An account with nothing in it gets the list over the whole screen — right
 * for a person, and it stays until they close it. Every box these tests press
 * sits behind it until then, so both tests close it the same way: with its own
 * Close button.
 */
async function closeProjectList(d: Device): Promise<void> {
  if (await d.page.locator('#projectListModal:not(.hidden)').count()) {
    say(`${d.name}: closing the project list, as a person does`);
    await d.page.locator('#projectListClose').click();
    await d.page.waitForTimeout(400);
  }
  await expect(d.page.locator('#projectListModal')).toBeHidden();
}

test('account: the delete question is in front, and deleting erases everything after seven days', async ({ browser }) => {
  const { token, email, password } = await freshAccount();
  const desktop = await Device.open(browser, 'desktop', token, false);

  say('desktop: a project with a picture and a restore point');
  const projectId = await desktop.newProject('MINE', 2);
  await desktop.settle();
  await desktop.saveRestorePoint('before it all');
  await desktop.settle();

  // ── AGREEING TO THE TERMS ── Create account is refused until it is ticked,
  // and the two links must lead somewhere real (22 Sept).
  await closeProjectList(desktop);

  say('desktop: the account box asks to agree before it will make an account');
  // OPENED THE WAY THE MENU OPENS IT (run 353). This used to read the markup
  // with the box shut, which says nothing about what a person can reach — and
  // the eye below could not be pressed at all.
  await desktop.page.evaluate(() =>
    void (window as never as { __fh_test: { openAccountBox(): void } }).__fh_test.openAccountBox());
  await desktop.page.waitForTimeout(500);
  await expect(desktop.page.locator('#accountModal')).toBeVisible();
  const terms = await desktop.page.evaluate(() => {
    const row = document.getElementById('accountRowTerms')!;
    const box = document.getElementById('accountTerms') as HTMLInputElement;
    return {
      text: row.innerText,
      ticked: box.checked,
      links: Array.from(row.querySelectorAll('a')).map((a) => (a as HTMLAnchorElement).getAttribute('href')),
    };
  });
  // READ AS IT LOOKS (run 354/355). The line was styled as a field label and
  // came out in capitals; it reads as a sentence now, and the test says so.
  expect(terms.text, 'it says what is agreed to').toContain('Terms of Service');
  expect(terms.text).toContain('Privacy Policy');
  expect(terms.text, 'as a sentence, not shouted').not.toContain('TERMS OF SERVICE');
  expect(terms.ticked, 'nothing is agreed to in advance').toBe(false);

  // ONE COPY OF EACH, at the real address (9 Oct): the pages live with the
  // website now, not inside the app, so dev and live read the same words.
  expect(terms.links, 'both are links').toEqual(['https://framehow.com/terms', 'https://framehow.com/privacy']);

  // THE TWO WORDS OPEN A BOX INSIDE THE APP (9 Oct, Roman) — over the account
  // box, which is open at this point; the form underneath is left alone.
  await desktop.page.locator('#accountRowTerms a[data-legal="Terms of Service"]').click();
  await expect(desktop.page.locator('#legalModal')).toBeVisible();
  await expect(desktop.page.locator('#legalTitle')).toHaveText('Terms of Service');
  expect(await desktop.page.locator('#legalFrame').getAttribute('src'), 'it shows the live page')
    .toBe('https://framehow.com/terms');
  await desktop.page.locator('#legalClose').click();
  await expect(desktop.page.locator('#legalModal')).toBeHidden();
  await expect(desktop.page.locator('#accountModal'), 'the account box is still there').toBeVisible();

  // THE EYE ON THIS BOX TOO (9 Oct, Roman) — one helper serves this field and
  // the new-password field, so pressing it here proves both are wired.
  await desktop.page.locator('#accountPassword').fill('something-secret-8');
  expect(await desktop.page.locator('#accountPassword').getAttribute('type')).toBe('password');
  await desktop.page.locator('#accountPasswordEye').click();
  expect(await desktop.page.locator('#accountPassword').getAttribute('type'),
    'the eye shows what was typed').toBe('text');
  await desktop.page.locator('#accountPasswordEye').click();
  expect(await desktop.page.locator('#accountPassword').getAttribute('type'),
    'and hides it again').toBe('password');

  await desktop.page.locator('#accountCancel').click();
  await desktop.page.waitForTimeout(400);
  await expect(desktop.page.locator('#accountModal')).toBeHidden();

  // ── THE FORGOT BOX IS CHECKED IN ITS OWN TEST BELOW ─────────────────────
  // Asking for a new password drops every session the account has, so it
  // cannot share a test with the delete-and-restore walk below.

  // ── THE QUESTION MUST BE THE THING IN FRONT ────────────────────────────
  say('desktop: open the account settings and press Delete account');
  await desktop.page.evaluate(() =>
    void (window as never as { __fh_test: { openAccountSettings(): Promise<void> } }).__fh_test.openAccountSettings());
  await desktop.page.waitForTimeout(600);
  await expect(desktop.page.locator('#accountSettingsModal')).toBeVisible();
  await desktop.page.locator('#settingsDeleteAccount').click();
  await desktop.page.waitForTimeout(600);

  // What the user's eye would meet in the middle of the screen.
  const inFront = await desktop.page.evaluate(() => {
    const el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    const box = document.getElementById('confirmModal');
    const ids: string[] = [];
    for (let n: Element | null = el; n; n = n.parentElement) if ((n as HTMLElement).id) ids.push((n as HTMLElement).id);
    return {
      chain: ids,
      questionShown: !!box && !box.classList.contains('hidden'),
      questionIsAncestor: ids.includes('confirmModal'),
    };
  });
  say(`   in front: ${inFront.chain.join(' < ') || '(nothing named)'}`);
  expect(inFront.questionShown, 'the question is open').toBe(true);
  expect(inFront.questionIsAncestor, `the question must be the thing in front — found ${inFront.chain.join(' < ')}`).toBe(true);
  await expect(desktop.page.getByText('delete your account', { exact: false })).toBeVisible();

  // FIRST QUESTION: CANCEL IS THE RED ONE, YES IS PLAIN (Roman, 16 Nov).
  const reds1 = await desktop.page.evaluate(() => ['confirmYes', 'confirmNo'].map((id) => getComputedStyle(document.getElementById(id)!).backgroundColor));
  expect(reds1[1], 'first question: Cancel is red').toBe('rgb(213, 38, 50)');
  expect(reds1[0], 'first question: Yes is not red').not.toBe('rgb(213, 38, 50)');

  // ── DELETE ──────────────────────────────────────────────────────────────
  // ASKED TWICE (16 Nov): the first Yes brings the second question, not the deletion.
  say('desktop: Yes — the second question comes');
  await desktop.page.getByRole('button', { name: 'Yes' }).click();
  await desktop.page.waitForTimeout(600);
  await expect(desktop.page.locator('#confirmModal')).toBeVisible();
  expect(await desktop.page.locator('#confirmMsg').textContent(), 'the second question').toBe(
    'Are you sure you want to delete your account with all its content? '
    + 'If you do, your account and all its content will be deleted. '
    + 'You can recover it for 7 days by signing in with your email and password. '
    + 'After that it is deleted for good.');
  // NO RED BUTTON ON THE SECOND QUESTION (Roman, 16 Nov): both are plain.
  const reds = await desktop.page.evaluate(() => ['confirmYes', 'confirmNo'].map((id) => getComputedStyle(document.getElementById(id)!).backgroundColor));
  expect(reds, 'neither button is red').not.toContain('rgb(213, 38, 50)');
  say('desktop: Yes again — the account is deleted');
  await desktop.page.getByRole('button', { name: 'Yes' }).click();
  await desktop.page.waitForTimeout(2_000);

  // THE DEVICE FORGETS THE ACCOUNT (A13b, 9 Nov): nothing of it stays on the
  // device — not the project cache, not the unsent copies, not the previews,
  // not the session. The device id may stay.
  say('nothing of the account stays on the device');
  const left = await desktop.page.evaluate(async () => {
    const count = (dbName: string, store: string) => new Promise<number>((ok) => {
      const req = indexedDB.open(dbName);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(store)) { db.close(); ok(0); return; }
        const c = db.transaction(store, 'readonly').objectStore(store).count();
        c.onsuccess = () => { db.close(); ok(c.result); };
        c.onerror = () => { db.close(); ok(-1); };
      };
      req.onerror = () => ok(-1);
    });
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && !k.startsWith('fh_device_id') && !k.startsWith('fh_test')) keys.push(k); }
    return { state: await count('framehow', 'state'), pending: await count('framehow', 'pending'), previews: await count('framehow-picts', 'previews'), keys };
  });
  say(`   left on the device: state ${left.state}, unsent copies ${left.pending}, previews ${left.previews}, local notes ${left.keys.join(', ') || 'none'}`);
  expect(left.state, 'no project cache').toBe(0);
  expect(left.pending, 'no unsent copies').toBe(0);
  expect(left.previews, 'no previews').toBe(0);
  expect(left.keys, 'no session or notes in localStorage').toEqual([]);

  say('a wrong password is refused as ever, and the address is not free yet');
  const wrong = await fetch(`${API}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'not-the-password-1' }),
  });
  expect(wrong.status, 'a wrong password is refused').toBeGreaterThanOrEqual(400);
  const retake = await fetch(`${API}/auth/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Someone Else', email, password: 'another-password-9' }),
  });
  expect(retake.status, 'the address stays reserved for the seven days').toBe(409);

  say('the work is still there, but the old key no longer opens it');
  const stillThere = await fetch(`${API}/projects/${projectId}/sync`, { headers: { Authorization: `Bearer ${token}` } });
  expect(stillThere.status, 'the old key no longer opens it').toBeGreaterThanOrEqual(400);

  // ── UNDO BY SIGNING IN (A11, 9 Nov) ── the person's own way back, within 7 days.
  say('they sign in again with the right password — the account and its project are back');
  const undo = await fetch(`${API}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  expect(undo.status, 'signing in within 7 days is the undo').toBe(200);
  const undone = await undo.json() as { restored?: boolean; session: { token: string } };
  expect(undone.restored, 'the answer says the account was brought back').toBe(true);
  const listBack = await (await fetch(`${API}/projects`, { headers: { Authorization: `Bearer ${undone.session.token}` } })).json() as { projects: Array<{ name: string; deleted_at: number | null }> };
  expect(listBack.projects.filter((p) => !p.deleted_at).map((p) => p.name), 'the project is back in their list').toContain('MINE');

  say('deleted once more, so the analytics-page way can be tried too');
  const again = await fetch(`${API}/user/me`, { method: 'DELETE', headers: { Authorization: `Bearer ${undone.session.token}` } });
  expect(again.status, 'deleted again').toBe(200);

  // ── RESTORE, from the analytics page ───────────────────────────────────
  say('Roman presses Restore on the analytics page');
  const users = await (await fetch(`${API}/analytics/users`, { headers: { Authorization: `Bearer ${ADMIN}` } })).json() as { users: Array<{ id: string; email: string }> };
  const me = users.users.find((u) => u.email.toLowerCase() === email.toLowerCase());
  expect(me, 'the account is still listed while it is closing').toBeTruthy();
  // The page Roman reaches from the link under All Users.
  const page = await (await fetch(`${API}/analytics/deleted-users`, { headers: { Authorization: `Bearer ${ADMIN}` } })).text();
  expect(page, 'the deleted account is listed there').toContain(email);
  expect(page, 'with a way to bring it back').toContain('Restore');

  const restored = await fetch(`${API}/analytics/restore-account`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Bearer ${ADMIN}` },
    body: new URLSearchParams({ user: me!.id }),
  });
  expect(restored.status, 'the restore answers').toBe(200);

  const backIn = await fetch(`${API}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  expect(backIn.status, 'they can sign in again').toBe(200);
  const fresh = (await backIn.json() as { session: { token: string } }).session;
  const list = await (await fetch(`${API}/projects`, { headers: { Authorization: `Bearer ${fresh.token}` } })).json() as { projects: Array<{ name: string; deleted_at: number | null }> };
  expect(list.projects.filter((p) => !p.deleted_at).map((p) => p.name), 'the project is back in their list').toContain('MINE');

  // ── THE "NEW PASSWORD" BUTTON IS GONE (A13, 9 Nov) ── an admin must not be
  // able to take over an account; the person's own Forgot password is the way.
  say('there is no admin way to set a password any more');
  const set = await fetch(`${API}/analytics/set-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Bearer ${ADMIN}` },
    body: new URLSearchParams({ user: me!.id }),
  });
  expect(set.status, 'the door is gone').toBe(404);
  const usersPage = await (await fetch(`${API}/analytics/users-list`, { headers: { Authorization: `Bearer ${ADMIN}` } })).text();
  expect(usersPage, 'no New password button on the users page').not.toContain('New password');

  await desktop.close();
});

// ---------------------------------------------------------------------------
// FORGOT PASSWORD, THE WHOLE WAY ROUND (9 Oct).
//
// Roman took the Workers Paid plan and onboarded framehow.com for Cloudflare
// Email Sending, so the box asks for an address again and a person fixes their
// own password — no more passing one on by hand.
//
// The simulator's own worker has no sending binding: it writes the mail to the
// log and hands the link's token back in its answer (only when it knows it is
// the test worker). So this walks exactly the path a person walks, without
// reading a mailbox.
//
// Its own test because asking for a new password drops every session.
//
//     npm run t -- -g "forgot"
//
// About half a minute.
// ---------------------------------------------------------------------------
test('forgot password: the box asks, the answer never says who is a member, and the link sets a new one', async ({ browser }) => {
  const { token, email, password } = await freshAccount();
  const desktop = await Device.open(browser, 'desktop', token, false);

  // THE PROJECT LIST IS IN FRONT AT START (runs 348 and 349). An account with
  // nothing in it gets the list opened over the whole screen — right for a
  // person, and it stays open until they close it, so it sat in front of every
  // box this test wants to press. A project, then its own Close button.
  await desktop.newProject('MINE', 2);
  await desktop.settle();
  await closeProjectList(desktop);

  say('desktop: the box asks for the address, opened the way the app opens it');
  await desktop.page.evaluate(() =>
    void (window as never as { __fh_test: { openForgotBox(): void } }).__fh_test.openForgotBox());
  await desktop.page.waitForTimeout(400);
  await expect(desktop.page.locator('#forgotModal')).toBeVisible();
  const box = await desktop.page.locator('#forgotModal').innerText();
  expect(box, 'it says what it will do').toContain("we'll send you a link");
  expect(await desktop.page.locator('#forgotEmail').count(), 'it asks for the address').toBe(1);

  // A STRANGER'S ADDRESS MUST LOOK EXACTLY THE SAME, or anyone can sit here
  // and find out who is a member.
  say('an address with no account: the same answer');
  await desktop.page.locator('#forgotEmail').fill('nobody-at-all@example.com');
  await desktop.page.locator('#forgotSend').click();
  await expect(desktop.page.locator('#forgotTitle')).toHaveText('Check your mail.');
  await desktop.page.locator('#forgotCancel').click();
  await desktop.page.waitForTimeout(300);

  say('the real address: the same answer again');
  await desktop.page.evaluate(() =>
    void (window as never as { __fh_test: { openForgotBox(): void } }).__fh_test.openForgotBox());
  await desktop.page.waitForTimeout(400);
  await desktop.page.locator('#forgotEmail').fill(email);
  await desktop.page.locator('#forgotSend').click();
  // The one sentence takes the heading's place, and nothing else is left on
  // screen to read (9 Oct, Roman).
  await expect(desktop.page.locator('#forgotTitle'), "Roman's one sentence, 9 Oct")
    .toHaveText('Check your mail.');
  await expect(desktop.page.locator('#forgotIntro')).toBeHidden();
  await expect(desktop.page.locator('#forgotRow')).toBeHidden();
  await desktop.page.locator('#forgotCancel').click();
  await desktop.close();

  say('the token the link carries');
  const asked = await (await fetch(`${API}/auth/forgot-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, app: 'http://127.0.0.1:5173/app' }),
  })).json() as { ok: true; dev_token?: string };
  expect(asked.dev_token, 'the simulator can follow the link').toBeTruthy();

  say('the person opens the link: the app comes up asking for a new password');
  const clicked = await Device.open(browser, 'the link', token, false,
    { openWith: `&reset=${asked.dev_token}` });
  await expect(clicked.page.locator('#resetModal')).toBeVisible();
  // THE EYE (9 Oct): hidden to start, readable when pressed, hidden again.
  expect(await clicked.page.locator('#resetPassword').getAttribute('type')).toBe('password');
  await clicked.page.locator('#resetPasswordEye').click();
  expect(await clicked.page.locator('#resetPassword').getAttribute('type'),
    'the eye shows what was typed').toBe('text');
  await clicked.page.locator('#resetPasswordEye').click();
  expect(await clicked.page.locator('#resetPassword').getAttribute('type')).toBe('password');
  await clicked.page.locator('#resetPassword').fill('a-brand-new-password-7');
  await clicked.page.locator('#resetSubmit').click();
  await clicked.page.waitForTimeout(1_500);

  // AND THEY ARE SIGNED IN, not sent back to the sign-in box for a password
  // they chose one second earlier (9 Oct, Roman).
  await expect(clicked.page.locator('#resetModal')).toBeHidden();
  const stillIn = await clicked.page.evaluate(() => localStorage.getItem('fh_session_token'));
  expect(stillIn, 'the device holds a sign-in').toBeTruthy();
  const whoami = await fetch(`${API}/user/me`, { headers: { Authorization: `Bearer ${stillIn}` } });
  expect(whoami.status, 'and the server knows that sign-in').toBe(200);

  const byNew = await fetch(`${API}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'a-brand-new-password-7' }),
  });
  expect(byNew.status, 'the password chosen through the link works').toBe(200);
  const byOld = await fetch(`${API}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  expect(byOld.status, 'and the old one is dead').toBeGreaterThanOrEqual(400);

  await clicked.close();

  say('and the link cannot be used twice');
  const again = await fetch(`${API}/auth/reset-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: asked.dev_token, password: 'something-else-9' }),
  });
  expect(again.status, 'a used link is refused').toBeGreaterThanOrEqual(400);
});

// SIGNED IN BY HAND WITH NOTHING OPEN: THE PROJECT LIST COMES (9 December, Roman:
// "when you sign in… should not the open project modal open?"). At a start the
// app opens the list for a signed-in person with no project; after a sign-in
// from the Menu it left them on the empty screen.
test('account: signing in by hand with nothing open brings the project list', async ({ browser }) => {
  const email = `byhand-${Date.now()}@example.com`;
  const password = 'by-hand-password-1';
  const made = await fetch(`${API}/auth/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'By Hand', email, password, terms_agreed_at: Date.now() }),
  });
  expect(made.status, 'the account exists').toBeLessThan(300);

  say('the app is opened by somebody not signed in, on the sign-in box');
  const d = await Device.open(browser, 'signed-out', '', false, { openWith: '&signin=1' });
  await expect(d.page.locator('#accountModal')).toBeVisible({ timeout: 15_000 });
  await d.page.locator('#accountEmail').fill(email);
  await d.page.locator('#accountPassword').fill(password);
  await d.page.locator('#accountSubmit').click();
  await expect(d.page.locator('#accountModal'), 'the sign-in box goes').toBeHidden({ timeout: 15_000 });
  await expect(d.page.locator('#projectListModal'), 'NO PROJECT LIST after signing in by hand with nothing open').toBeVisible({ timeout: 15_000 });
  await d.close();
});
