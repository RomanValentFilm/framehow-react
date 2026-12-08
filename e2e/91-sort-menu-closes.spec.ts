// THE SHOOTING ORDER MENU CLOSES ON A TAP ELSEWHERE (8 December, Roman on the
// iPad: "while the shooting order menu was open and I clicked elsewhere, the
// menu stayed open"). It used to close only by its own button.
//
// A tap in the menu still works as before; a tap on SORT BY still closes it;
// a tap anywhere else closes it too, and leaves SORT BY unlit when no order
// is open.
//
//     npm run t -- -g "sort menu closes"
//
// Half a minute.

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 60_000 });   // half a minute's work — a stuck tap must not cost five

test('sort menu closes on a tap elsewhere, and stays open for a tap inside it', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'desktop', token);
  await d.newProject('Sort menu closes', 4);
  await d.settle();
  // (run 888: the project list lay over the page and took the tap meant for SORT BY)
  await d.page.evaluate(() => document.getElementById('projectListModal')?.classList.add('hidden'));   // as tests 19 and 38 do
  await d.page.waitForTimeout(200);

  const menu = d.page.locator('#sortDropdown');
  const open = async () => { await d.page.click('#sortByBtn'); await expect(menu, 'the menu is open').toBeVisible(); };

  say('open, tap on a card: the menu closes, SORT BY is no longer lit');
  await open();
  await d.page.locator('.frame-card, .grid3x2-card-wrap').first().click({ position: { x: 5, y: 5 } });
  await expect(menu, 'A TAP ELSEWHERE LEFT THE MENU OPEN').toBeHidden();
  expect(await d.page.locator('#sortByBtn').evaluate((b) => b.classList.contains('active')), 'SORT BY is not lit with no order open').toBe(false);

  say('open, tap inside the menu (on its own background): it stays open');
  await open();
  await menu.dispatchEvent('click');          // on the menu itself, not on one of its lines
  await d.page.waitForTimeout(200);
  await expect(menu, 'a tap inside the menu closed it').toBeVisible();

  say('its own button still closes it');
  await d.page.click('#sortByBtn');
  await expect(menu, 'SORT BY no longer closes its menu').toBeHidden();

  await d.close();
});
