// NOTHING SCROLLS BEHIND A LAYER (11 December, Roman, iPhone: in the draw view a
// finger moved outside the picture scrolled the 3x2 behind it, and closing the
// draw view landed somewhere else).
//
// A finger that moves on a layer covering the page (the draw view, the full
// view, the boxes…) moves only what can scroll inside that layer — the page
// behind is held. On the page itself a finger still scrolls as always.
//
// The finger is played by touch events sent to the element; the guard answers
// by cancelling the move (that is what stops the iPhone scrolling the page).
//
//     npm run t -- -g "nothing scrolls behind"

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 180_000 });

/** A one-finger move from y to y-60 on the element; true when the app held it. */
async function fingerUp(d: Device, selector: string): Promise<boolean> {
  return d.page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement | null;
    if (!el) throw new Error(`nothing on screen for ${sel}`);
    const r = el.getBoundingClientRect();
    const x = r.left + 4, y = r.top + r.height / 2;
    const ev = (type: string, cy: number) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      const t = [{ clientX: x, clientY: cy, target: el }];
      Object.defineProperty(e, 'touches', { value: t });
      Object.defineProperty(e, 'changedTouches', { value: t });
      return e;
    };
    el.dispatchEvent(ev('touchstart', y));
    const notHeld = el.dispatchEvent(ev('touchmove', y - 60));
    el.dispatchEvent(ev('touchend', y - 60));
    return !notHeld;
  }, selector);
}

test('nothing scrolls behind the draw view; the page itself still scrolls', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'phone', token, false, { phone: { width: 844, height: 390 } });
  await d.newProject('Nothing behind', 6);
  await d.settle();
  if (await d.page.locator('#projectListModal').isVisible()) {
    await d.page.locator('#projectListClose').click(); await d.page.waitForTimeout(300);
  }

  say('on the page itself: a finger moving up is NOT held (the page scrolls as always)');
  expect(await fingerUp(d, '#mainScroll'), 'THE PAGE ITSELF NO LONGER SCROLLS').toBe(false);

  say('the draw view open: a finger moving up beside the picture is held');
  await d.openBigView(0, 'floor', 0);
  expect(await d.page.locator('.fs-overlay').count(), 'the draw view is open').toBe(1);
  expect(await fingerUp(d, '.fs-overlay'), 'A FINGER ON THE DRAW VIEW STILL SCROLLS THE PAGE BEHIND').toBe(true);
  await d.waitForLog('page behind held: a finger moved on .fs-overlay', 5_000);
  await d.closeBigView();
  await d.page.waitForTimeout(300);

  say('closed again: the page scrolls as always');
  expect(await fingerUp(d, '#mainScroll'), 'AFTER THE DRAW VIEW THE PAGE NO LONGER SCROLLS').toBe(false);
  await d.close();
});

// THE MENU AND SETUPS (Roman, same evening: "when a menu is longer than the screen
// it has to scroll (the menu itself, not the page behind)… but if you have the
// SETUP open, then you should be able to scroll the page behind it").
test('nothing scrolls behind the Menu, which scrolls itself; with SETUPS open the page still scrolls', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'desktop', token);
  await d.newProject('Menu and setups', 6);
  await d.settle();
  if (await d.page.locator('#projectListModal').isVisible()) {
    await d.page.locator('#projectListClose').click(); await d.page.waitForTimeout(300);
  }

  say('the Menu open: a finger on it does not move the page; the Menu can scroll itself');
  await d.page.evaluate(() => document.getElementById('mainMenu')!.classList.add('open'));
  await d.page.waitForTimeout(150);
  const menu = await d.page.evaluate(() => {
    const m = document.getElementById('mainMenu')!;
    const cs = getComputedStyle(m);
    return { overflowY: cs.overflowY, maxHeight: cs.maxHeight };
  });
  say(`   the Menu: overflow-y ${menu.overflowY}, max-height ${menu.maxHeight}`);
  expect(menu.overflowY, 'THE MENU CANNOT SCROLL ITSELF').toBe('auto');
  expect(menu.maxHeight, 'THE MENU HAS NO LIMIT: IT CAN RUN PAST THE SCREEN').not.toBe('none');
  expect(await fingerUp(d, '#mainMenu'), 'A FINGER ON THE MENU STILL SCROLLS THE PAGE BEHIND').toBe(true);
  await d.page.evaluate(() => document.getElementById('mainMenu')!.classList.remove('open'));

  say('SETUPS open: the storyboard behind it still scrolls');
  await d.page.locator('#setupsBtn').click();
  await d.page.waitForTimeout(500);
  expect(await d.page.evaluate(() => document.body.classList.contains('setup-lock')), 'SETUPS is open').toBe(true);
  expect(await fingerUp(d, '#mainScroll'), 'WITH SETUPS OPEN THE PAGE NO LONGER SCROLLS').toBe(false);
  expect(await fingerUp(d, '#setupBar'), 'A FINGER ON THE SETUP BAR IS HELD — SETUPS IS NOT A LAYER').toBe(false);
  await d.close();
});
