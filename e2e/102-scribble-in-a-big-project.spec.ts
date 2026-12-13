// THE PENCIL OF 3x2 IN A BIG PROJECT (13 December, Roman, a project of 136
// shots: on the iPad "the pencil is not working at all… no lines", none of the
// scribbles that are there show; on the desktop "almost frozen").
//
// MEASURED on his iPad: "scribble: the surface is 2360×32970 points = 77.8
// million (page 1180×16485 px, density 2.00)". An iPad draws nothing on a
// surface over 16.7 million. The surface was one canvas as large as the whole
// 3x2 page. The lines he drew blind were kept all the same — each shot keeps
// its own scribbles — they only could not be painted.
//
// The rule, as agreed with him: each shot keeps its own scribbles, and the
// screen paints what is on screen. So here, on an iPad-sized screen with 136
// shots:
//   · the surface stays far under what an iPad can draw on, wherever the page is;
//   · a line at the top shows; a line far down the page shows;
//   · a line from one shot into the next lands on both shots;
//   · back at the top, the first line is there again (painted from what the
//     shot keeps);
//   · the other device gets them.
//
//     npm run t -- -g "pencil in a big project"
//
// About a minute.

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 300_000 });

type Surface = { points: number; width: number; height: number; top: number; covers: number; page: number } | null;
type Door = { __fh_test: {
  scribbleSurface(): Surface;
  scribbleInkAt(i: number, dx: number, dy: number): boolean;
  scribbleAcross(a: number, b: number): void;
  scribbleCount(i: number): number;
} };

const IPAD_LIMIT = 16_700_000;

test('the pencil in a big project: 136 shots on an iPad — the surface stays small, lines show at the top and far down', async ({ browser }) => {
  const { token } = await freshAccount();
  const ipad = await Device.open(browser, 'ipad', token, true);
  const pid = await ipad.newProject('Big scribble', 136);
  expect(pid).toBeTruthy();
  await ipad.settle();
  if (await ipad.page.locator('#projectListModal').isVisible().catch(() => false)) {
    await ipad.page.locator('#projectListClose').click(); await ipad.page.waitForTimeout(300);
  }
  await ipad.setView('grid3x2');
  await ipad.page.waitForTimeout(800);
  await ipad.setScribbleMode(true);
  await ipad.page.waitForTimeout(300);

  const surface = () => ipad.page.evaluate(() => (window as never as Door).__fh_test.scribbleSurface());
  const ink = (i: number) => ipad.page.evaluate((x) => (window as never as Door).__fh_test.scribbleInkAt(x, 0.55, 0.5), i);
  const count = (d: Device, i: number) => d.page.evaluate((x) => (window as never as Door).__fh_test.scribbleCount(x), i);
  const goTo = async (i: number) => {
    await ipad.page.evaluate((x) => {
      const cards = document.querySelectorAll('.grid3x2-card-wrap');
      (cards[x] as HTMLElement | undefined)?.scrollIntoView({ block: 'center' });
    }, i);
    await ipad.page.waitForTimeout(500);
  };

  let s = await surface();
  expect(s, 'the scribble surface is on the page').toBeTruthy();
  say(`   at the top: the surface is ${s!.width}×${s!.height} = ${(s!.points / 1e6).toFixed(1)} million points, over ${Math.round(s!.covers)} of the page's ${Math.round(s!.page)} px`);
  expect(s!.page, 'the 3x2 page of 136 shots is many screens long').toBeGreaterThan(8000);
  expect(s!.points, 'THE SCRIBBLE SURFACE IS LARGER THAN AN iPAD CAN DRAW ON — nothing would show').toBeLessThan(IPAD_LIMIT);
  expect(s!.covers, 'the surface covers the whole page again').toBeLessThan(s!.page / 2);

  say('a line on shot 1: kept by the shot, and to be seen');
  expect(await ipad.scribble(0), 'shot 1 keeps the line').toBe(1);
  expect(await ink(0), 'THE LINE ON SHOT 1 IS NOT TO BE SEEN').toBe(true);

  say('far down the page, shot 121: the surface has come along');
  await goTo(120);
  s = await surface();
  say(`   at shot 121: the surface starts ${Math.round(s!.top)} px down the page, ${(s!.points / 1e6).toFixed(1)} million points`);
  expect(s!.top, 'THE SURFACE DID NOT COME ALONG WITH THE PAGE').toBeGreaterThan(1000);
  expect(s!.points, 'the surface is still small far down the page').toBeLessThan(IPAD_LIMIT);
  expect(await ipad.scribble(120), 'shot 121 keeps the line').toBe(1);
  expect(await ink(120), 'THE LINE ON SHOT 121 IS NOT TO BE SEEN').toBe(true);

  say('one line from shot 121 into shot 122: a piece for each');
  await ipad.page.evaluate(() => (window as never as Door).__fh_test.scribbleAcross(120, 121));
  await ipad.page.waitForTimeout(200);
  expect(await count(ipad, 120), 'shot 121 got its piece of the line').toBe(2);
  expect(await count(ipad, 121), 'SHOT 122 DID NOT GET ITS PIECE OF THE LINE').toBe(1);

  say('back at the top: the first line is there again');
  await goTo(0);
  s = await surface();
  expect(s!.top, 'the surface is back at the top').toBeLessThan(50);
  expect(await ink(0), 'BACK AT THE TOP THE LINE ON SHOT 1 IS GONE FROM THE SCREEN').toBe(true);

  say('the other device gets them');
  await ipad.page.waitForTimeout(1500);       // the pencil sends when the hand has stopped for a second
  await ipad.settle();
  const desktop = await Device.open(browser, 'desktop', token);
  await desktop.openProject(pid!);
  await desktop.settle();
  expect(await count(desktop, 0), 'the desktop has the line on shot 1').toBe(1);
  expect(await count(desktop, 120), 'the desktop has both lines on shot 121').toBe(2);
  expect(await count(desktop, 121), 'the desktop has the piece on shot 122').toBe(1);

  await desktop.close();
  await ipad.close();
});
