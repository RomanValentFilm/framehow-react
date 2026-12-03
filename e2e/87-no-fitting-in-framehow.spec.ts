// FITTING IS NOT PART OF FRAMEHOW (3 December, Roman).
//
// Fitting becomes an app of its own. Until then Framehow has no door into it:
//   · the start box has no FITTING button — 9x16 stands alone, in the middle
//   · the project list does not show a fitting project (it stays on the server)
//   · "Costume & Make-up Dept." is not offered as a profession
// 9x16 and 16×9 projects are untouched. The switch (src/lib/fittingSwitch.ts)
// brings the doors back — that is what the Fitting app will use.
//
//     npm run t -- -g "no fitting in Framehow"
//
// About a minute. NEEDS THE SERVER OF 3 DEC (the list carries each project's kind).

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 240_000 });

const hook = <T>(d: Device, fn: string): Promise<T> =>
  d.page.evaluate((f) => (window as never as { __fh_test: Record<string, () => T> }).__fh_test[f as string](), fn);

async function startBoxChoices(d: Device): Promise<{ choices: string[]; nineSixteenOffCentre: number }> {
  await hook<void>(d, 'openStartBox');
  await expect(d.page.locator('.new-project-modal')).toBeVisible({ timeout: 10_000 });
  const got = await d.page.evaluate(() => {
    const box = document.querySelector('.new-project-modal') as HTMLElement;
    const choices = Array.from(box.querySelectorAll('[data-choice]')).map((b) => b.getAttribute('data-choice') ?? '');
    const b = box.getBoundingClientRect(); const p = (box.querySelector('[data-choice="portrait"]') as HTMLElement).getBoundingClientRect();
    return { choices, nineSixteenOffCentre: Math.abs((p.left + p.width / 2) - (b.left + b.width / 2)) };
  });
  await d.page.locator('.new-project-modal [data-choice="cancel"]').click();
  await expect(d.page.locator('.new-project-modal')).toHaveCount(0);
  return got;
}

async function listedNames(d: Device): Promise<string[]> {
  await d.page.evaluate(() => { void (window as never as { __fh_test: { openProjectList(): Promise<void> } }).__fh_test.openProjectList(); });
  // The storage line can be drawn from memory before the list has arrived — wait for a row that is always there.
  await d.page.waitForFunction(() => Array.from(document.querySelectorAll('#projectListContent .project-list-name'))
    .some((n) => (n.textContent ?? '').trim() === 'NF WIDE'), undefined, { timeout: 20_000 });
  await d.page.waitForTimeout(300);
  const names = await d.page.evaluate(() =>
    Array.from(document.querySelectorAll('#projectListContent .project-list-name')).map((n) => (n.textContent ?? '').trim()));
  await d.page.locator('#projectListClose').click();
  await expect(d.page.locator('#projectListModal')).toBeHidden({ timeout: 10_000 });
  return names;
}

test('no fitting in Framehow: no FITTING button, no fitting project in the list, 9x16 stays', async ({ browser }) => {
  const { token } = await freshAccount();
  const desktop = await Device.open(browser, 'desktop', token);

  // Three projects, one of each kind, made through the simulator's own door.
  await desktop.newProjectOfKind('NF WIDE', 'landscape', 2);
  await desktop.settle();
  await desktop.newProjectOfKind('NF UPRIGHT', 'portrait', 2);
  await desktop.settle();
  await desktop.newProjectOfKind('NF FITTING', 'fitting', 2);
  await desktop.settle();
  // ...and a storyboard open at the end, so the fitting is not the open project.
  await desktop.newProjectOfKind('NF LAST', 'landscape', 1);
  await desktop.settle();
  expect((await Device.projectNames(token)).sort(), 'all four are on the server').toEqual(['NF FITTING', 'NF LAST', 'NF UPRIGHT', 'NF WIDE']);

  say('desktop: the start box has no FITTING, and 9x16 stands in the middle');
  const box = await startBoxChoices(desktop);
  expect(box.choices, 'the start box, in its order').toEqual(['pdf', 'images', 'scratch', 'portrait', 'open', 'cancel']);
  expect(box.nineSixteenOffCentre, '9x16 is centred in the box').toBeLessThan(2);

  say('desktop: the list shows the storyboards and the 9x16 project, not the fitting');
  const names = await listedNames(desktop);
  say(`   listed: ${[...new Set(names)].join(' · ')}`);
  expect(names, 'the 16×9 project is listed').toContain('NF WIDE');
  expect(names, 'the 9x16 project is listed').toContain('NF UPRIGHT');
  expect(names, 'the fitting is not listed').not.toContain('NF FITTING');
  expect((await Device.projectNames(token)), 'and nothing was deleted: the fitting is still on the server').toContain('NF FITTING');

  say('desktop: "Costume & Make-up Dept." is not offered, at Create account or in Account settings');
  const professions = await desktop.page.evaluate(() => ({
    create: Array.from(document.querySelectorAll('#accountProfession option')).map((o) => (o as HTMLOptionElement).value),
    settings: Array.from(document.querySelectorAll('#settingsProfession option')).map((o) => (o as HTMLOptionElement).value),
  }));
  expect(professions.create, 'Create account').not.toContain('costume_makeup');
  expect(professions.create, 'the others are still there').toContain('production_designer');
  expect(professions.settings, 'Account settings').not.toContain('costume_makeup');

  // THE SWITCH BRINGS THE DOORS BACK — the Fitting app's way in.
  say('desktop: with the switch on, the FITTING button and the fitting project are there again');
  await desktop.page.evaluate(() => localStorage.setItem('fh_fitting', 'on'));
  const boxOn = await startBoxChoices(desktop);
  expect(boxOn.choices, 'FITTING is back beside 9x16').toEqual(['pdf', 'images', 'scratch', 'portrait', 'fitting', 'open', 'cancel']);
  expect(await listedNames(desktop), 'the fitting is listed again').toContain('NF FITTING');
  await desktop.page.evaluate(() => localStorage.removeItem('fh_fitting'));

  await desktop.close();
});
