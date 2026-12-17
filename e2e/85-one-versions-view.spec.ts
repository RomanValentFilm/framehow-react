// ONE VIEW OF A SHOT WITH ITS VERSIONS (30 November, Roman).
//
// "maybe M+2 and M+3 is too many views... we should keep only M+2 and call it
// differently" — VERSIONS, his word.
//   · a storyboard shows VERSIONS and no M+3
//   · whatever asks a storyboard for the old M+3 view gets VERSIONS — also a
//     project left in M+3 by an older version
//   · a fitting keeps its gallery (the same view under its own name: PICK since 17 Dec, LOOKS GALLERY before)
//
//     npm run t -- -g "one versions view"

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 300_000 });

type Door = { __fh_test: { viewMode(): string } };
const vm = (d: Device) => d.page.evaluate(() => (window as never as Door).__fh_test.viewMode());
const clearTheWay = async (d: Device) => {
  for (const sel of ['#projectListClose', '#accountCancel']) {
    const b = d.page.locator(sel);
    if (await b.isVisible().catch(() => false)) await b.click();
  }
};

test('one versions view: a storyboard has VERSIONS and no M+3; a fitting keeps its gallery (PICK)', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'desktop', token);

  say('a storyboard: VERSIONS is there, M+3 is not');
  await d.newProjectOfKind('ONE VIEW', 'landscape', 3);
  await d.settle();
  await clearTheWay(d);
  const versions = d.page.locator('.view-btn[data-view="overview"]');
  const mPlus3 = d.page.locator('.view-btn[data-view="grid4"]');
  await expect(versions).toBeVisible();
  await expect(versions).toHaveText('VERSIONS');
  await expect(mPlus3, 'M+3 IS STILL SHOWN IN A STORYBOARD').toBeHidden();

  say('VERSIONS pressed: the view of a shot with its versions');
  await versions.click();
  await expect.poll(() => vm(d), { timeout: 10_000 }).toBe('overview');

  say('something asks for the old M+3 view: it gets VERSIONS');
  await d.setView('main');
  await d.setView('grid4');
  await expect.poll(() => vm(d), { timeout: 10_000 }).toBe('overview');

  say('a fitting keeps its gallery, now called PICK');
  await d.newProjectOfKind('ONE VIEW FIT', 'fitting', 2);
  await d.settle();
  await clearTheWay(d);
  await expect(mPlus3).toBeVisible();
  await expect(mPlus3).toHaveText('PICK');
  await mPlus3.click();
  await expect.poll(() => vm(d), { timeout: 10_000 }).toBe('grid4');
  await d.close();
});

// ON A LYING iPHONE THE BUTTON IS NOT THERE (30 Nov, Roman: "shall we not show
// the VERSIONS button in horizontal iphone... since you cannot press it
// anyway? (keep fittings as are)"). Pressed there, it only said the view is
// for bigger screens.
test('one versions view: a lying iPhone shows no VERSIONS in a storyboard', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'phone', token, false, { phone: { width: 844, height: 390 } });
  const shown = (view: string) => d.page.evaluate((v) => {
    const b = document.querySelector(`.view-btn[data-view="${v}"]`) as HTMLElement | null;
    return b ? getComputedStyle(b).display !== 'none' : null;
  }, view);

  for (const kind of ['landscape', 'portrait'] as const) {
    say(`a ${kind} storyboard on the lying iPhone: no VERSIONS`);
    await d.newProjectOfKind(`LYING ${kind}`, kind, 3);
    await d.settle();
    await clearTheWay(d);
    expect(await shown('overview'), `VERSIONS IS SHOWN on a lying iPhone (${kind} project) — it cannot be used there`).toBe(false);
  }

  await d.close();
});
