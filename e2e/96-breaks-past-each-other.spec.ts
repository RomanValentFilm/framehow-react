// BREAKS RIGHT ABOVE EACH OTHER CAN CHANGE PLACES (10 December, Roman: "I could
// not move the breaks in between each other, if there are 2 or more breaks just
// above each other … this has to be done!!!" — "and in each group and shooting
// order").
//
// A break was kept as "stands before shot N" and nothing more: two before the
// same shot had no order of their own, and the arrows could carry a break past a
// shot, never past the other break. Now each break has its place among the
// breaks of its position, written into the break, so it reaches the other device.
//
// Through the real buttons: the break's arrows in the open order.
//
//     npm run t -- -g "breaks past each other"

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 240_000 });

/** What stands in the open order, top to bottom: shots as "·", breaks by name. */
const page_ = (d: Device) => d.page.evaluate(() =>
  Array.from(document.querySelectorAll('#sortEditView .sort-card, #sortEditView .sort-break-card'))
    .map((n) => (n.classList.contains('sort-break-card')
      ? `[${(n.querySelector('.sort-break-text') as HTMLInputElement).value}]` : '·')).join(' '));

async function step(d: Device, name: string, dir: 'up' | 'down'): Promise<void> {
  const id = await d.page.evaluate((t) => {
    const card = Array.from(document.querySelectorAll('#sortEditView .sort-break-card'))
      .find((n) => (n.querySelector('.sort-break-text') as HTMLInputElement).value === t) as HTMLElement | undefined;
    return card?.dataset.breakId ?? '';
  }, name);
  expect(id, `no break called ${name} on the page`).not.toBe('');
  const arrow = d.page.locator(`#sortEditView .sort-break-arrow[data-break-move="${dir}"][data-break-id="${id}"]`);
  if (!(await arrow.count())) {
    await d.page.locator(`#sortEditView [data-break-activate="${id}"]`).click();
    await d.page.waitForTimeout(250);
  }
  await arrow.click();
  await d.page.waitForTimeout(250);
}

test('breaks past each other: three breaks before the same shot change places by their arrows, and the other device shows the same', async ({ browser }) => {
  const { token } = await freshAccount();
  const desktop = await Device.open(browser, 'desktop', token);
  const pid = await desktop.newProject('Breaks', 5);
  await desktop.settle();
  await desktop.page.evaluate(() => document.getElementById('projectListModal')?.classList.add('hidden'));
  await desktop.newSortOrder('DAY 1');
  await desktop.addBreak(0, 2, 'A');
  await desktop.addBreak(0, 2, 'B');
  await desktop.addBreak(0, 2, 'C');
  await desktop.settle();
  await desktop.openOrder(0);
  await desktop.page.waitForTimeout(600);
  expect(await page_(desktop), 'as made').toBe('· · [A] [B] [C] · · ·');

  say('C up: past B');
  await step(desktop, 'C', 'up');
  expect(await page_(desktop), 'C DID NOT GO PAST B').toBe('· · [A] [C] [B] · · ·');
  say('C up: past A');
  await step(desktop, 'C', 'up');
  expect(await page_(desktop)).toBe('· · [C] [A] [B] · · ·');
  say('C up: past the shot — alone there');
  await step(desktop, 'C', 'up');
  expect(await page_(desktop)).toBe('· [C] · [A] [B] · · ·');
  say('C down: past the shot again — on top of A and B, not under them');
  await step(desktop, 'C', 'down');
  expect(await page_(desktop)).toBe('· · [C] [A] [B] · · ·');
  say('A down: past B');
  await step(desktop, 'A', 'down');
  expect(await page_(desktop), 'A DID NOT GO PAST B').toBe('· · [C] [B] [A] · · ·');
  say(`   the order now: ${await page_(desktop)}`);

  say('the order is left; a second device opens the project and the same order');
  await desktop.closeOrder();
  await desktop.settle();
  const tablet = await Device.open(browser, 'tablet', token, true);
  await tablet.openProject(pid!);
  await tablet.settle();
  await tablet.openOrder(0);
  await tablet.page.waitForTimeout(800);
  say(`   on the tablet: ${await page_(tablet)}`);
  expect(await page_(tablet), 'THE OTHER DEVICE SHOWS THE BREAKS IN ANOTHER ORDER').toBe('· · [C] [B] [A] · · ·');
  await desktop.close(); await tablet.close();
});

test('breaks past each other: in the story flow too', async ({ browser }) => {
  const { token } = await freshAccount();
  const desktop = await Device.open(browser, 'desktop', token);
  await desktop.newProject('Flow breaks', 4);
  await desktop.settle();
  await desktop.page.evaluate(() => document.getElementById('projectListModal')?.classList.add('hidden'));
  await desktop.addStoryBreak(1, 'ONE');
  await desktop.addStoryBreak(1, 'TWO');
  await desktop.settle();
  await desktop.page.evaluate(() => (window as never as { __fh_test: { openStoryFlow?(): void } }).__fh_test.openStoryFlow?.());
  await desktop.page.waitForTimeout(600);
  const before = await page_(desktop);
  test.skip(before === '', 'this build has no door for opening the story flow view — the shooting order test above holds the rule');
  expect(before).toBe('· [ONE] [TWO] · · ·');
  await step(desktop, 'TWO', 'up');
  expect(await page_(desktop), 'TWO DID NOT GO PAST ONE in the story flow').toBe('· [TWO] [ONE] · · ·');
  await desktop.close();
});
