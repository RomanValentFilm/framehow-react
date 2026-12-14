// A PASTE ONTO A SHOT'S OWN CARD GOES UP (13 December, Roman's iPhone: a picture
// copied from a version and pasted onto shot 7 — "it didn't sync").
//
// The card showed the pasted picture but kept the server's name of the OLD one.
// A picture with such a name is never sent — the name is — and the shot did not
// even count as changed: the other device kept the old picture, and this device
// would have shown the old one again at its next start.
//
// Here: a shot with a picture on its own card (saved), another picture on a
// version; COPY on the version, PASTE on the shot. Then
//   · the server holds ANOTHER picture for the shot's own card than before;
//   · after a restart this device still shows the pasted picture;
//   · the other device shows it too.
//
//     npm run t -- -g "paste onto a shot"
//
// About a minute.

import { test, expect } from '@playwright/test';
import { deflateSync } from 'zlib';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 240_000 });

const API = 'http://127.0.0.1:8787';

function png(W: number, H: number, r: number, g: number, b: number): string {
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) { raw[y * (W * 3 + 1)] = 0; for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; } }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf: Buffer) => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

type Door = { __fh_test: {
  copyVersion(i: number, s: string, v: number): void;
  pasteOnMain(i: number): Promise<void>;
  pressPasteOnMain(i: number): void;
  answerOverride(yes: boolean): Promise<void>;
  mainPictureSize(i: number): Promise<{ w: number; h: number } | null>;
} };

/** The server's picture for the FIRST shot's own card (its file's name), or null. */
async function mainPictureOnServer(token: string, projectId: string): Promise<string | null> {
  const tree = await (await fetch(`${API}/projects/${projectId}/sync`, { headers: { Authorization: `Bearer ${token}` } })).json() as {
    frames: Array<{ id: string; sort_order: number }>;
    versions: Array<{ id: string; frame_id: string; type: string }>;
    images: Array<{ version_id: string; r2_key: string; deleted_at?: number | null }>;
  };
  const first = [...tree.frames].sort((a, b) => a.sort_order - b.sort_order)[0];
  const main = tree.versions.find((v) => v.frame_id === first?.id && v.type === 'main');
  return tree.images.find((i) => i.version_id === main?.id && !i.deleted_at)?.r2_key ?? null;
}

const mainSize = (d: Device) => d.page.evaluate(() => (window as never as Door).__fh_test.mainPictureSize(0));
async function untilMainIs(d: Device, w: number, ms = 30_000): Promise<{ w: number; h: number } | null> {
  const t0 = Date.now();
  let s = await mainSize(d).catch(() => null);
  while ((!s || s.w !== w) && Date.now() - t0 < ms) { await d.page.waitForTimeout(700); s = await mainSize(d).catch(() => null); }
  return s;
}

test('a paste onto a shot\'s own card goes up: the server, a restart and the other device all have the pasted picture', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'desktop', token);
  const pid = await d.newProject('Paste onto a shot', 2);
  expect(pid).toBeTruthy();
  await d.settle();
  await d.page.evaluate(() => document.getElementById('projectListModal')?.classList.add('hidden'));

  say('shot 1 gets a picture on its own card (48 wide) — saved');
  await d.uploadPicture(0, 'main', png(48, 32, 200, 40, 40));
  await d.settle();
  let before: string | null = null;
  for (let t = 0; t < 30 && !before; t++) { before = await mainPictureOnServer(token, pid!); if (!before) await d.page.waitForTimeout(1000); }
  say(`   the server's picture for shot 1: ${before ? before.split('/').pop() : 'NONE'}`);
  expect(before, 'the first picture reached the server').toBeTruthy();
  expect((await mainSize(d))?.w, 'the card shows the 48-wide picture').toBe(48);

  say('a second picture (64 wide) on a version of shot 1 — saved');
  await d.uploadPicture(0, 'ver', png(64, 32, 40, 200, 40));
  await d.settle();

  say('COPY on the version, PASTE on the shot\'s own card');
  await d.page.evaluate(() => (window as never as Door).__fh_test.copyVersion(0, 'ver', 0));
  await d.page.evaluate(() => (window as never as Door).__fh_test.pasteOnMain(0));
  expect((await untilMainIs(d, 64, 8000))?.w, 'the card shows the pasted (64-wide) picture').toBe(64);
  await d.page.waitForTimeout(1500);
  await d.settle();

  let after = await mainPictureOnServer(token, pid!);
  for (let t = 0; t < 30 && after === before; t++) { await d.page.waitForTimeout(1000); after = await mainPictureOnServer(token, pid!); }
  say(`   the server's picture for shot 1 now: ${after ? after.split('/').pop() : 'NONE'}`);
  for (const l of (await d.log()).filter((x) => /paste|push|delta|sending|nothing changed/i.test(x)).slice(0, 20)) say(`   · ${l}`);
  expect(after, 'THE SERVER STILL HOLDS THE OLD PICTURE FOR THE SHOT — the paste never went up').not.toBe(before);
  expect(after, 'the shot has a picture on the server').toBeTruthy();

  say('this device is started again: still the pasted picture');
  await d.reload();
  await d.settle();
  expect((await untilMainIs(d, 64))?.w, 'AFTER A RESTART THE OLD PICTURE IS BACK ON THE CARD').toBe(64);

  say('the other device: the pasted picture');
  const ipad = await Device.open(browser, 'ipad', token, true);
  await ipad.openProject(pid!);
  await ipad.settle();
  expect((await untilMainIs(ipad, 64))?.w, 'THE OTHER DEVICE SHOWS THE OLD PICTURE (or none)').toBe(64);

  await ipad.close();
  await d.close();
});

// …AND WHEN A FETCH LANDS WHILE THE QUESTION IS OPEN (14 December, full run 946:
// this very test, red). "Override the original frame?" stands open as long as
// the person takes; a fetch meanwhile rebuilds the shots, and the answer pasted
// onto a shot that was no longer the project's — the log said "paste: … a
// picture", the card kept the old one, nothing was left of the paste.
test('a paste onto a shot: a fetch lands while the "override?" question is open — the paste still lands', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'desktop', token);
  const pid = await d.newProject('Paste under a fetch', 2);
  expect(pid).toBeTruthy();
  await d.settle();
  await d.page.evaluate(() => document.getElementById('projectListModal')?.classList.add('hidden'));
  const ipad = await Device.open(browser, 'ipad', token, true);
  await ipad.openProject(pid!);
  await ipad.settle();

  await d.uploadPicture(0, 'main', png(48, 32, 200, 40, 40));
  await d.settle();
  await d.uploadPicture(0, 'ver', png(64, 32, 40, 200, 40));
  await d.settle();
  let before: string | null = null;
  for (let t = 0; t < 30 && !before; t++) { before = await mainPictureOnServer(token, pid!); if (!before) await d.page.waitForTimeout(1000); }
  expect(before, 'the first picture reached the server').toBeTruthy();

  say('COPY on the version, PASTE on the shot — the question is left open');
  await d.page.evaluate(() => (window as never as Door).__fh_test.copyVersion(0, 'ver', 0));
  await d.page.evaluate(() => (window as never as Door).__fh_test.pressPasteOnMain(0));
  await d.page.waitForTimeout(300);

  say('meanwhile the iPad renames THAT shot, and the desktop fetches it — the shot under the question is rebuilt');
  await ipad.settle();                                   // (it has the two pictures first)
  await ipad.renameFrame(0, 'FROM THE IPAD');
  await ipad.push();                                     // (run 947: without this the name never left the iPad — the test's fault)
  await ipad.settle();
  // the desktop is not being touched, so it would not ask by itself: asked for here, until it has it
  for (let t = 0; t < 20 && (await d.frameLabel(0)) !== 'FROM THE IPAD'; t++) {
    await d.startPullWithoutWaiting();
    await d.page.waitForTimeout(1500);
  }
  await d.page.waitForTimeout(800);
  expect(await d.frameLabel(0), 'the fetch has landed under the open question').toBe('FROM THE IPAD');

  say('now the answer: yes');
  await d.page.evaluate(() => (window as never as Door).__fh_test.answerOverride(true));
  expect((await untilMainIs(d, 64, 8000))?.w, 'THE PASTE WENT ONTO A SHOT THAT IS NO LONGER THE PROJECT\'S — the card kept the old picture').toBe(64);
  expect(await d.frameLabel(0), 'the name the iPad gave is still there after the paste').toBe('FROM THE IPAD');
  await d.page.waitForTimeout(1500);
  await d.settle();
  let after = await mainPictureOnServer(token, pid!);
  for (let t = 0; t < 30 && after === before; t++) { await d.page.waitForTimeout(1000); after = await mainPictureOnServer(token, pid!); }
  for (const l of (await d.log()).filter((x) => /paste|pull: remote/i.test(x)).slice(0, 8)) say(`   · ${l}`);
  expect(after, 'the server still holds the old picture — the paste never went up').not.toBe(before);
  // (run 948: an iPad nobody touches does not ask the server by itself — it is asked for here, as a tap would)
  let onIpad = await mainSize(ipad).catch(() => null);
  for (let t = 0; t < 25 && onIpad?.w !== 64; t++) {
    await ipad.startPullWithoutWaiting();
    await ipad.page.waitForTimeout(1500);
    onIpad = await mainSize(ipad).catch(() => null);
  }
  expect(onIpad?.w, 'the iPad shows the pasted picture').toBe(64);

  await ipad.close();
  await d.close();
});
