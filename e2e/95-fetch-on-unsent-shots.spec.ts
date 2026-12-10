// A FETCH THAT LANDS ON SHOTS THE SERVER HAS NOT GOT (10 December, Roman's iPad).
//
// A new project of 135 shots; its first save was still going up (the pictures
// take minutes). Meanwhile he made a group and a shooting order, wrote a break,
// and left the order. Leaving an order asks for a catch-up fetch — forced — and
// it landed while the save was in the air: the server knew no shot yet.
// "then i could not click to 3x2 at all and then everything went crazy".
//
// His log: every kept shot came out with a NEW number (126bb5→136 … adb7d4→270);
// the group and the order, put back as unsent work, still spoke the old numbers:
// "shots with no name yet, left out of the orders/groups: 2, 4, 5, 7" — the
// group showed 0 of 135 and the order had lost its shots.
//
// Two things, each with its own test:
//   1. a shot the device keeps through a fetch keeps its NUMBER and everything
//      filed under it — versions, group, order;
//   2. the catch-up after leaving an order WAITS for a save that is going up.
//
//     npm run t -- -g "shots the server has not got"

import { test, expect } from '@playwright/test';
import { deflateSync } from 'zlib';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 300_000 });

function colourPng(r: number, g: number, b: number): string {
  const W = 48, H = 32;
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) { raw[y * (W * 3 + 1)] = 0; for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; } }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf: Buffer) => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

type Whole = {
  shots: { name: string; versions: Record<string, unknown[]> }[];
  groups: { name: string; shots: string[] }[];
  orders: { name: string; group: string | null; shots: string[] }[];
};
const wholeOf = async (d: Device): Promise<Whole> => JSON.parse(await d.whole()) as Whole;
const numbersOf = (d: Device) => d.page.evaluate(() =>
  (window as never as { __fh_test: { frameNumbers?(): number[] } }).__fh_test.frameNumbers?.() ?? []);

test('shots the server has not got: a fetch that lands on them leaves their numbers, their versions, their group and their order', async ({ browser }) => {
  const { token } = await freshAccount();
  const desktop = await Device.open(browser, 'desktop', token);
  const pid = await desktop.newProject('Kept', 4);
  await desktop.settle();
  await desktop.page.evaluate(() => document.getElementById('projectListModal')?.classList.add('hidden'));
  const tablet = await Device.open(browser, 'tablet', token, true);
  await tablet.openProject(pid!);
  await Device.waitUntilTheyAgree(desktop, tablet);

  say('from here on no save of the desktop gets through (fetches pass, saves not)');
  await desktop.page.route(`**/projects/${pid}/sync*`, (route) =>
    route.request().method() === 'POST' ? route.abort() : route.continue());

  await desktop.newFrameAfter(3);
  await desktop.newFrameAfter(4);
  await desktop.uploadPicture(4, 'ver', colourPng(200, 40, 40));
  const late = await desktop.makeGroup('LATE', [4, 5]);
  await desktop.enterGroup(late);
  await desktop.page.waitForTimeout(800);

  const before = await wholeOf(desktop);
  const numbersBefore = await numbersOf(desktop);
  const groupBefore = before.groups.find((g) => g.name === 'LATE')!;
  say(`   before: group LATE holds ${groupBefore.shots.length} shots, shot 5 has ${before.shots[4].versions.ver.length} version(s); numbers ${numbersBefore.join(' ')}`);
  expect(groupBefore.shots.length).toBe(2);
  expect(groupBefore.shots.some((n) => n.startsWith('?')), 'the group names its shots').toBe(false);
  expect(before.shots[4].versions.ver.length, 'the new shot has its version').toBeGreaterThan(0);

  // (run 916: with nothing new on the server the fetch said "nothing newer" and
  // touched nothing. Roman's server HAD moved. So the other device writes something.)
  say('meanwhile the tablet renames shot 1 — the server now holds something newer, and neither of the desktop\'s new shots');
  await tablet.renameFrame(0, 'FROM THE TABLET');
  await tablet.settle();

  say('a shooting order is made in the group and left: the catch-up fetch comes');
  // (making an order through this door also leaves it, as the person did — and leaving asks for the fetch)
  const mark = await desktop.mark();
  await desktop.newSortOrder('LATE DAY');
  // (run 917: here the fetch keeps the two shots by the app's FIRST way — a place
  // held for them in the server's answer — and says so in these words. The second
  // way, for a server that holds no shot at all as in Roman's log, cannot be
  // reached from a test any more: the catch-up now waits for the save, see the
  // next test. It was corrected by reading; this test holds the first way.)
  await desktop.waitForLogAfter(mark, 'of your own work through this pull', 30_000);
  await desktop.page.waitForTimeout(2000);

  const after = await wholeOf(desktop);
  const numbersAfter = await numbersOf(desktop);
  const groupAfter = after.groups.find((g) => g.name === 'LATE');
  const orderAfter = after.orders.find((o) => o.name === 'LATE DAY');
  say(`   after:  group LATE holds ${groupAfter?.shots.map((n) => n.slice(0, 6)).join(',')}; order LATE DAY ${orderAfter?.shots.map((n) => n.slice(0, 6)).join(',')}; numbers ${numbersAfter.join(' ')}`);
  expect(numbersAfter, 'THE KEPT SHOTS CAME OUT WITH NEW NUMBERS').toEqual(numbersBefore);
  expect(groupAfter, 'THE GROUP LOST ITS SHOTS to a fetch').toEqual(groupBefore);
  expect(orderAfter?.shots, 'THE SHOOTING ORDER LOST ITS SHOTS to a fetch').toEqual(groupBefore.shots);
  expect(after.shots[4].versions, 'THE VERSIONS OF A KEPT SHOT WERE DROPPED by a fetch').toEqual(before.shots[4].versions);

  say('the line is back: everything goes up, and a second device gets the same project');
  await desktop.page.unroute(`**/projects/${pid}/sync*`);
  await desktop.nudge();
  await desktop.settle();
  await tablet.nudge();
  await Device.waitUntilTheyAgree(desktop, tablet);
  await desktop.close(); await tablet.close();
});

test('shots the server has not got: leaving an order while a save is going up waits for the save, then catches up', async ({ browser }) => {
  const { token } = await freshAccount();
  const desktop = await Device.open(browser, 'desktop', token);
  const pid = await desktop.newProject('Waits', 4);
  await desktop.settle();
  await desktop.page.evaluate(() => document.getElementById('projectListModal')?.classList.add('hidden'));

  say('every save now takes six seconds to get through (fetches pass at once)');
  await desktop.page.route(`**/projects/${pid}/sync*`, async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 6000));
    try { await route.continue(); } catch { /* the hold was lifted meanwhile (run 916) */ }
  });

  await desktop.newFrameAfter(3);
  await desktop.newFrameAfter(4);
  const late = await desktop.makeGroup('LATE', [4, 5]);
  await desktop.enterGroup(late);

  say('an order is made and left while the save is in the air');
  const mark = await desktop.mark();
  await desktop.newSortOrder('LATE DAY');
  await desktop.waitForLogAfter(mark, 'the catch-up waits: a save is still going up', 15_000);
  const before = await wholeOf(desktop);
  await desktop.page.waitForTimeout(9000);
  const kept = (lines: string[]) => lines.filter((l) => l.includes('kept a frame the server has not seen yet')).length;
  expect(kept(await desktop.log()), 'A FETCH LANDED ON SHOTS THE SERVER HAD NOT BEEN GIVEN YET').toBe(kept(mark));

  await desktop.page.unroute(`**/projects/${pid}/sync*`, { behavior: 'ignoreErrors' });
  await desktop.settle();
  const after = await wholeOf(desktop);
  expect(after.groups, 'the group as it was').toEqual(before.groups);
  expect(after.orders, 'the order as it was').toEqual(before.orders);
  const tablet = await Device.open(browser, 'tablet', token, true);
  await tablet.openProject(pid!);
  await Device.waitUntilTheyAgree(desktop, tablet);
  await desktop.close(); await tablet.close();
});
