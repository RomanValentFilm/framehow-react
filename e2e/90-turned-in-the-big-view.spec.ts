// THE PHONE IS TURNED WHILE THE BIG VIEW IS OPEN (7 December, Roman's iPhone).
//
// He opened DRAW with the phone upright, turned it to have more room, drew,
// and closed the view with the two arrows: "the scroll does not land on that
// card but somewhere above". The turn lays the page out anew behind the view,
// and nothing put the card back in sight.
//
// After a turn, closing the big view leaves the card you drew on in sight.
// Without a turn, closing leaves the page exactly where it stood.
//
//     npm run t -- -g "turned in the big view"
//
// About a minute.

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 300_000 });

const UPRIGHT = { width: 390, height: 844 };
const WIDE = { width: 844, height: 390 };

/** The 3x2 card of the shot at `index`: where it is on the screen, and its id. */
async function card(d: Device, index: number, fid?: string) {
  return d.page.evaluate(([i, id]) => {
    const all = Array.from(document.querySelectorAll('.grid3x2-card-wrap')) as HTMLElement[];
    const el = id ? all.find((c) => c.dataset.g3fid === id) : all[i as number];
    if (!el) throw new Error(`no 3x2 card ${id ? 'for shot ' + id : 'at ' + i} (${all.length} on the page)`);
    const wrap = (el.querySelector('.canvas-wrap') as HTMLElement | null) ?? el;
    const r = wrap.getBoundingClientRect();
    const midX = r.left + r.width / 2, midY = r.top + r.height / 2;
    return {
      fid: el.dataset.g3fid as string,
      top: Math.round(r.top), bottom: Math.round(r.bottom),
      inSight: midY > 0 && midY < window.innerHeight && midX > 0 && midX < window.innerWidth,
      screen: `${window.innerWidth}×${window.innerHeight}`,
    };
  }, [index, fid ?? ''] as [number, string]);
}

test('turned in the big view: closing it leaves you on the card you drew on', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'phone', token, false, { phone: UPRIGHT });
  await d.newProjectOfKind('TURNED IN THE BIG VIEW', 'landscape', 15);
  await d.settle();
  if (await d.page.locator('#projectListModal').isVisible()) {
    await d.page.locator('#projectListClose').click(); await d.page.waitForTimeout(300);
  }
  await d.setView('grid3x2');
  await d.page.waitForTimeout(500);

  say('upright: shot 10 is brought to the middle of the screen');
  await d.page.evaluate(() => {
    const all = Array.from(document.querySelectorAll('.grid3x2-card-wrap')) as HTMLElement[];
    all[9].scrollIntoView({ block: 'center' });
  });
  await d.page.waitForTimeout(600);
  const before = await card(d, 9);
  expect(before.inSight, 'the test did not get shot 10 on the screen to begin with').toBe(true);

  say('the big view opens on it, the phone is turned, a line is drawn, the view is closed');
  await d.openBigView(9, 'ver', 0);
  await d.page.waitForTimeout(500);
  await d.page.setViewportSize(WIDE);
  await d.page.waitForTimeout(1200);
  expect(await d.strokeInOpenBigView(9, 'ver', 0), 'the line drawn after the turn is kept').toBe(1);
  await d.closeBigView();
  await d.page.waitForTimeout(900);

  const after = await card(d, 9, before.fid);
  say(`after closing: the card stands at ${after.top}–${after.bottom} on a ${after.screen} screen`);
  expect(after.inSight, `AFTER A TURN THE BIG VIEW LEFT YOU OFF YOUR CARD: shot 10 stands at ${after.top}–${after.bottom} `
    + `on a ${after.screen} screen — the page was not put on the card you drew on.`).toBe(true);

  say('and with NO turn, closing the view moves nothing');
  const y0 = await d.page.evaluate(() => Math.round(window.scrollY));
  const still0 = await card(d, 9, before.fid);
  await d.openBigView(9, 'ver', 0);
  await d.page.waitForTimeout(500);
  await d.closeBigView();
  await d.page.waitForTimeout(900);
  const y1 = await d.page.evaluate(() => Math.round(window.scrollY));
  const still1 = await card(d, 9, before.fid);
  expect(Math.abs(y1 - y0), `closing with no turn moved the page by ${y1 - y0}`).toBeLessThanOrEqual(2);
  expect(Math.abs(still1.top - still0.top), `closing with no turn moved the card by ${still1.top - still0.top}`).toBeLessThanOrEqual(2);

  await d.close();
});
