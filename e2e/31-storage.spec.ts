// THE ACCOUNT'S STORAGE (#533).
//
// Roman, 21 September: the beta has a limit per account. The user must see it
// coming — a notice at 80, 90 and 95 % — and the figure in the OPEN modal
// (grey below 80 %, red from 80 %). When the account is full the app says so
// once, the work stays safe on the device, pushes wait, and DELETE NOW in the
// project list frees a project's space at once — after which the waiting work
// goes up by itself.
//
// The simulator's worker honours a header that lowers the limit for one
// device, so the account fills in a minute with 200 KB pictures of noise.
//
//     npm run t -- -g "storage"
//
// About three minutes.

import { test, expect } from '@playwright/test';
import * as zlib from 'zlib';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 300_000 });

// A PNG OF NOISE, STORED UNCOMPRESSED, so its size is what we say it is
// (256 × 200 × 4 bytes ≈ 200 KB). Random bytes so no two are the same file.
function noisePng(width: number, height: number): string {
  const crcTable = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c;
  }
  const crc = (buf: Buffer): number => {
    let c = -1;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;   // 8-bit RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;                                        // filter: none
    for (let i = 1; i <= width * 4; i++) raw[y * (width * 4 + 1) + i] = (Math.random() * 256) | 0;
  }
  const idat = zlib.deflateSync(raw, { level: 0 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

// 7.3, not 6 (28 Oct, run 513): the library's previews count in the storage
// now, about 45 KB each next to a 205 KB picture, so the same steps — 25
// pictures past 80 %, 28 past 90 %, 30 past 95 %, the 31st full — need a
// slightly bigger test account.
const LIMIT_MB = 7.3;
const PICTURE = () => noisePng(256, 200);   // ≈ 205 KB each

test('storage: the figure, the 80/90/95 % notices, full, DELETE NOW, and the waiting work goes up', async ({ browser }) => {
  const { token } = await freshAccount();
  const desktop = await Device.open(browser, 'desktop', token, false, { storageLimitMb: LIMIT_MB });

  // ── A SMALL PROJECT TO DELETE LATER ─────────────────────────────────────
  say('desktop: project "OLD" with 5 pictures (about 1 MB)');
  const oldId = await desktop.newProject('OLD', 3);
  await desktop.settle();
  await desktop.uploadPictures(0, 'ver', [PICTURE(), PICTURE(), PICTURE(), PICTURE(), PICTURE()]);
  await desktop.settle();
  // A DELETED SHOT leaves a deletion record on the server (Roman's Uboot and
  // Workflow, 21 Sept): the record did not go with the project, so the
  // database refused to delete the project at all. OLD carries one.
  await desktop.deleteFrame(2);
  await desktop.push();
  await desktop.settle();
  let st = await desktop.storage();
  expect(st.figure, 'the push answer must carry the storage figure').toBeTruthy();
  expect(st.figure!.limit, 'the simulator limit').toBe(Math.round(LIMIT_MB * 1024 * 1024));
  expect(st.figure!.used, '5 pictures of ~205 KB').toBeGreaterThan(1_000_000);
  expect(st.noticedStep, 'no notice below 80 %').toBe(0);

  const line0 = await desktop.readStorageLine();
  expect(line0.text).toMatch(/^Storage \d+(\.\d)? of \d+(\.\d)? MB · \d+ %$/);
  expect(line0.red, 'grey below 80 %').toBe(false);
  // Below 80 % a live row offers no Delete now (Roman, 21 Sept).
  expect((await desktop.countDeleteNow()).live, 'no Delete now on live rows below 80 %').toBe(0);

  // ── THE BIG PROJECT ──────────────────────────────────────────────────────
  say('desktop: project "BIG" — 20 pictures at once → past 80 %');
  const bigId = await desktop.newProject('BIG', 3);
  await desktop.settle();
  // The iPad is on BIG too, so a sync can land while the desktop's picker is open.
  const ipad = await Device.open(browser, 'ipad', token, true, { storageLimitMb: LIMIT_MB });
  await ipad.openProject(bigId!);
  await ipad.settle();
  const twenty = Array.from({ length: 20 }, PICTURE);
  await desktop.uploadPicturesDuringPull(0, 'ver', twenty, ipad);
  await desktop.settle();
  const wholeAfter = JSON.parse(await desktop.whole()) as { shots: Array<{ versions: Record<string, unknown[]> }> };
  expect(wholeAfter.shots[0].versions['ver']?.length ?? 0, 'the 20 pictures must land despite the pull').toBeGreaterThanOrEqual(20);
  await desktop.page.waitForFunction(() => {
    const s = (window as never as { __fh_test: { storage(): { noticedStep: number } } }).__fh_test.storage();
    return s.noticedStep >= 80;
  }, undefined, { timeout: 60_000 });
  st = await desktop.storage();
  say(`   used ${(st.figure!.used / 1048576).toFixed(2)} MB — step ${st.noticedStep}`);
  expect(st.noticedStep, 'the 80 % notice').toBe(80);
  const lineHigh = await desktop.readStorageLine();
  expect(lineHigh.red, 'red from 80 %').toBe(true);
  // From 80 % every live row offers Delete now.
  expect((await desktop.countDeleteNow()).live, 'Delete now on live rows from 80 %').toBeGreaterThanOrEqual(2);

  say('desktop: 3 more → past 90 %');
  await desktop.uploadPictures(1, 'ver', [PICTURE(), PICTURE(), PICTURE()]);
  await desktop.settle();
  await desktop.page.waitForFunction(() =>
    (window as never as { __fh_test: { storage(): { noticedStep: number } } }).__fh_test.storage().noticedStep >= 90,
    undefined, { timeout: 60_000 });
  st = await desktop.storage();
  say(`   used ${(st.figure!.used / 1048576).toFixed(2)} MB — step ${st.noticedStep}`);
  expect(st.noticedStep, 'the 90 % notice').toBe(90);

  say('desktop: 2 more → past 95 %');
  await desktop.uploadPictures(2, 'ver', [PICTURE(), PICTURE()]);
  await desktop.settle();
  await desktop.page.waitForFunction(() =>
    (window as never as { __fh_test: { storage(): { noticedStep: number } } }).__fh_test.storage().noticedStep >= 95,
    undefined, { timeout: 60_000 });
  st = await desktop.storage();
  say(`   used ${(st.figure!.used / 1048576).toFixed(2)} MB — step ${st.noticedStep}`);
  expect(st.noticedStep, 'the 95 % notice').toBe(95);
  expect(st.full, 'not full yet').toBe(false);
  const usedBeforeFull = st.figure!.used;

  // ── FULL ────────────────────────────────────────────────────────────────
  say('desktop: one more → the server says FULL; the work stays on the device');
  const markFull = await desktop.mark();
  await desktop.uploadPictures(2, 'ver', [PICTURE()]);
  await desktop.waitForLogAfter(markFull, 'storage FULL', 60_000);
  st = await desktop.storage();
  expect(st.full, 'the app knows it is full').toBe(true);
  // The STORAGE FULL note is on screen, and behind it the project list opened by itself.
  await expect(desktop.page.getByText('STORAGE FULL', { exact: true })).toBeVisible({ timeout: 10_000 });
  // The box says the number and both ways out, and its buttons take you there
  // (11 Nov): OPEN PROJECTS opens the list straight in Edit Projects.
  const full = (await desktop.page.locator('#importantNote').innerText()).replace(/\s+/g, ' ');
  expect(full, 'the number is said').toMatch(/Your account's \d+(\.\d+)? MB of storage is full\./);
  expect(full, 'the LIBRARY is named as a way out').toContain('Delete pictures in the LIBRARY, or delete projects you no longer need.');
  expect(full, 'no "beta" any more').not.toContain('beta');
  await desktop.page.getByRole('button', { name: "OPEN PROJECTS' LIST" }).click();
  await expect(desktop.page.locator('#projectListModal')).toBeVisible({ timeout: 10_000 });
  await expect(desktop.page.locator('#projectListEdit'), 'the list opens in Edit Projects').toHaveText('Done', { timeout: 10_000 });
  await desktop.page.locator('#projectListClose').click();   // leaves Edit mode
  await desktop.page.locator('#projectListClose').click();   // closes
  await expect(desktop.page.locator('#projectListModal')).toBeHidden({ timeout: 10_000 });
  // EVERY BUTTON ON THE NOTICE DOES WHAT IT SAYS (11 Nov — Roman cannot fill an
  // account by hand to try them, so the test presses each one).
  const again = () => desktop.page.evaluate(() => (window as never as { __fh_test: { storageFullNotice(): void } }).__fh_test.storageFullNotice());
  const note = desktop.page.locator('#importantNote');
  say('the notice again: OPEN LIBRARY opens the library');
  await again();
  await expect(note).toBeVisible({ timeout: 10_000 });
  expect(await note.locator('button').allInnerTexts(), 'three buttons, in this order').toEqual(['OPEN LIBRARY', "OPEN PROJECTS' LIST", 'Not now']);
  const reds = await note.locator('button').evaluateAll((bs) => bs.filter((b) => getComputedStyle(b).backgroundColor === 'rgb(213, 38, 50)').length);
  expect(reds, 'no button on it is red').toBe(0);
  expect(await note.evaluate((n) => getComputedStyle(n.firstElementChild as Element).textAlign), 'its text is centred').toBe('center');
  await note.getByRole('button', { name: 'OPEN LIBRARY' }).click();
  await expect(note).toBeHidden({ timeout: 10_000 });
  await expect(desktop.page.locator('#pictsLibrary'), 'THE LIBRARY DID NOT OPEN').toBeVisible({ timeout: 15_000 });
  await expect(desktop.page.locator('#projectListModal'), 'and the project list stayed shut').toBeHidden();
  await desktop.page.evaluate(() => (window as never as { __fh_test: { closeLibrary(): void } }).__fh_test.closeLibrary());
  await expect(desktop.page.locator('#pictsLibrary')).toHaveCount(0, { timeout: 10_000 });
  say('the notice again: Not now only closes it');
  await again();
  await expect(note).toBeVisible({ timeout: 10_000 });
  await note.getByRole('button', { name: 'Not now' }).click();
  await expect(note).toBeHidden({ timeout: 10_000 });
  await expect(desktop.page.locator('#projectListModal'), 'nothing opens').toBeHidden();
  await expect(desktop.page.locator('#pictsLibrary'), 'nothing opens').toHaveCount(0);
  // Left alone, it must not keep asking: the retry holds while full.
  const markHold = await desktop.mark();
  await desktop.page.waitForTimeout(12_000);
  const since = (await desktop.log()).length - markHold.length;
  const asks = (await desktop.log()).slice(0, Math.max(since, 0)).filter((l) => l.includes('retry push start')).length;
  expect(asks, 'no retry while the account is full').toBe(0);
  expect((await desktop.read()).frames.length, 'nothing lost on screen').toBe(3);

  // A PULL LANDS WHILE THE PICTURE WAITS (run 312): the iPad changes a shot,
  // the desktop pulls. The refused picture must survive the pull AND still be
  // sent once there is room — the pull used to record its shot as matching.
  say('ipad: renames a shot; desktop pulls while the refused picture is waiting');
  const markPull = await desktop.mark();
  await ipad.renameFrame(0, 'WHILE FULL');
  await ipad.push();
  await ipad.settle();
  await desktop.startPullWithoutWaiting();
  await desktop.waitForLogAfter(markPull, 'arrangement arrived', 30_000);
  await desktop.waitForLogAfter(markPull, 'the server has not got', 10_000);
  const whole26 = JSON.parse(await desktop.whole()) as { shots: Array<{ versions: Record<string, unknown[]> }> };
  expect(whole26.shots[2].versions['ver']?.length ?? 0, 'the refused picture survives the pull').toBe(3);

  // ── A PROJECT WITH UNSENT WORK IS NOT DELETED BLIND (16 Nov, Roman) ─────
  // The save is stopped while the storage is full — the new name with it. The
  // list must carry the name THIS device has, and Delete now must ask first.
  say('desktop: renames BIG while full → the list shows the new name, Delete now asks about the unsent work');
  await desktop.page.evaluate(() => (window as never as { __fh_test: { renameOpenProject(n: string): void } }).__fh_test.renameOpenProject('BIG RENAMED'));
  await desktop.page.waitForTimeout(1_500);
  expect((await Device.projectsWithState(token)).map((p) => p.name).sort(), 'the server still has the old name').toEqual(['BIG', 'OLD']);
  await desktop.page.evaluate(() => { void (window as never as { __fh_test: { openProjectList(): Promise<void> } }).__fh_test.openProjectList(); });
  await desktop.page.waitForFunction(() => (document.getElementById('projectListStorage')?.textContent ?? '').includes('Storage'), undefined, { timeout: 15_000 });
  const renamedRow = desktop.page.locator('#projectListContent .project-list-row', { hasText: 'BIG RENAMED' }).first();
  await expect(renamedRow, 'the row carries the name this device has').toBeVisible({ timeout: 10_000 });
  await desktop.page.locator('#projectListEdit').click();
  await desktop.page.waitForTimeout(300);
  await desktop.page.locator('#projectListContent .project-list-row', { hasText: 'BIG RENAMED' }).first().locator('.project-list-delete-now').click();
  await expect(desktop.page.locator('#confirmModal')).toBeVisible({ timeout: 5_000 });
  expect(await desktop.page.locator('#confirmMsg').textContent(), 'the unsent work is said first')
    .toBe('This project has work on this device that is not saved to the server yet. Delete anyway?');
  await desktop.page.locator('#confirmNo').click();
  await expect(desktop.page.locator('#confirmModal'), 'No closes the question').toBeHidden({ timeout: 5_000 });
  await expect(desktop.page.locator('#projectListModal'), 'the list stays').toBeVisible();
  expect((await Device.projectsWithState(token)).map((p) => p.name).sort(), 'No deleted nothing').toEqual(['BIG', 'OLD']);
  await desktop.page.locator('#projectListClose').click();   // leaves Edit mode
  await desktop.page.locator('#projectListClose').click();   // closes
  await expect(desktop.page.locator('#projectListModal')).toBeHidden({ timeout: 10_000 });

  // ── ACCOUNT SETTINGS SHOW THE STORAGE TOO (3 Dec, Roman) ────────────────
  // The same words as the OPEN PROJECT box, a thin bar under them, red while high.
  say('desktop: Account settings carry the storage line and its bar');
  await desktop.page.evaluate(() => { void (window as never as { __fh_test: { openAccountSettings(): Promise<void> } }).__fh_test.openAccountSettings(); });
  await expect(desktop.page.locator('#accountSettingsModal')).toBeVisible({ timeout: 10_000 });
  await expect(desktop.page.locator('#settingsStorageText'), 'the figure is said').toHaveText(/^Storage [\d.]+ of [\d.]+ MB · \d+ %$/, { timeout: 10_000 });
  const fillShare = await desktop.page.evaluate(() => {
    const bar = document.querySelector('#settingsStorage .account-storage-bar') as HTMLElement; const fill = document.getElementById('settingsStorageFill') as HTMLElement;
    return bar.getBoundingClientRect().width > 0 ? fill.getBoundingClientRect().width / bar.getBoundingClientRect().width : -1;
  });
  expect(fillShare, 'the bar is filled as far as the storage is').toBeGreaterThan(0.5);
  await expect(desktop.page.locator('#accountSettingsModal .account-plan-name')).toHaveText('PLAN: Free during launch. Includes 500 MB of storage.');
  await desktop.page.locator('#settingsClose').click();
  await expect(desktop.page.locator('#accountSettingsModal')).toBeHidden({ timeout: 10_000 });
  await desktop.page.evaluate(() => (window as never as { __fh_test: { renameOpenProject(n: string): void } }).__fh_test.renameOpenProject('BIG'));

  // ── DELETE NOW ──────────────────────────────────────────────────────────
  say('desktop: DELETE NOW on "OLD" — space at once, and the waiting picture goes up by itself');
  const markFreed = await desktop.mark();
  await desktop.deleteProjectNow(oldId!);
  await desktop.waitForLogAfter(markFreed, 'room again', 30_000);
  await desktop.waitForLogAfter(markFreed, 'push OK', 60_000);
  await desktop.settle();
  st = await desktop.storage();
  say(`   used ${(st.figure!.used / 1048576).toFixed(2)} MB — full=${st.full}`);
  expect(st.full, 'room again').toBe(false);
  expect(st.figure!.used, 'the 26th picture went up; OLD is gone').toBeGreaterThan(usedBeforeFull - 1_100_000);
  expect(st.figure!.used).toBeLessThan(LIMIT_MB * 1024 * 1024);

  // The server agrees: OLD is gone for good, BIG holds every picture.
  const listed = await Device.projectsWithState(token);
  expect(listed.map((p) => p.name), 'OLD gone for good, not just deleted').toEqual(['BIG']);
  const tree = await (await fetch(`http://127.0.0.1:8787/projects/${bigId}`, { headers: { Authorization: `Bearer ${token}` } })).json() as { images: unknown[] };
  expect(tree.images.length, '26 pictures on the server').toBe(26);

  // The other device sees the same figure from the list alone.
  const ipadLine = await ipad.readStorageLine();
  expect(ipadLine.red, 'still above 80 %').toBe(true);
  expect(ipadLine.text).toMatch(/of \d+(\.\d)? MB/);

  await desktop.close();
  await ipad.close();
});
