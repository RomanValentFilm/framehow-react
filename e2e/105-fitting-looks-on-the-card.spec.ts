// A FITTING HAS NO MAIN PICTURE (17 December 2026, Roman — "Way B", docs/fitting-plan-17dec.md).
//
// Roman on dev: "I just drew on L1 in LOOKS and it's not showing in CAST on the canvas of the same talent."
//   · a talent's card in CAST shows a LOOK — the first one, until a look gets stars; then the one with the most
//   · the arrows go look 1, 2, 3 … and stop at both ends: look 1 never twice, never a main picture
//   · an empty talent says "tap to add LOOKS for this talent"
//   · a tap on the photo opens LOOKS on that talent; PICK under the card opens PICK on it
//   · under the card: HIDE and PICK
//
//     npm run t -- -g "looks on the card"

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 300_000 });

const RED = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAe0lEQVR4nO3PUQkAIBTAwJfGAPav'
  + 'YR9D+HEIgwW4zVn764YLGtCCBrSgAS1oQAsa0IIGtKABLWhACxrQgga0oAEtaEALGtCCBrSgAS1o'
  + 'QAsa0IIGtKABLWhACxrQgga0oAEtaEALGtCCBrSgAS1oQAsa0IIGtKABLXjsAvoi0Q8CaWIRAAAA'
  + 'AElFTkSuQmCC';

type Door = { __fh_test: { viewMode(): string } };
const vm = (d: Device) => d.page.evaluate(() => (window as never as Door).__fh_test.viewMode());
const clearTheWay = async (d: Device) => {
  for (const sel of ['#projectListClose', '#accountCancel']) {
    const b = d.page.locator(sel);
    if (await b.isVisible().catch(() => false)) await b.click();
  }
};
/** What the card of talent n (0-based) shows in CAST. */
const card = (d: Device, n: number) => d.page.evaluate((i) => {
  const w = document.querySelectorAll('.grid3x2-container .grid3x2-card-wrap')[i as number] as HTMLElement;
  const vis = (e: Element | null) => { if (!e) return false; const r = (e as HTMLElement).getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const cvs = w.querySelector('canvas') as HTMLCanvasElement | null;
  let painted = 0;
  if (cvs) { const px = cvs.getContext('2d')!.getImageData(0, 0, cvs.width, cvs.height).data; for (let k = 3; k < px.length; k += 4 * 97) if (px[k] > 0) painted++; }
  return {
    look: (w.querySelector('.g3-look-tab')?.textContent ?? '').trim(),
    hint: ((w.querySelector('.canvas-hint') as HTMLElement | null)?.innerText ?? '').replace(/\s+/g, ' ').trim(),
    left: vis(w.querySelector('.nav-arrow-left')), right: vis(w.querySelector('.nav-arrow-right')),
    painted: painted > 0,
    under: Array.from(w.querySelectorAll('.act-btn')).filter(vis).map((b) => (b.textContent ?? '').trim()),
    stars: w.querySelectorAll('.star-btn').length,
    rating: w.querySelectorAll('.star-btn .star-lvl svg[fill="#fff"]').length,
  };
}, n);

test('looks on the card: a talent\'s CAST card shows a look (star rule), arrows 1-2-3, tap → LOOKS, PICK → PICK', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'desktop', token);

  say('a fitting of 3 talents; talent 1 gets three looks (pictures), talent 2 and 3 stay empty');
  await d.newProjectOfKind('LOOKS ON THE CARD', 'fitting', 3);
  await d.settle();
  await clearTheWay(d);
  await d.page.locator('#stripBtn-ver').click();
  await expect.poll(() => vm(d), { timeout: 10_000 }).toBe('ver');
  await d.uploadPictures(0, 'ver', [RED, RED, RED]);
  await d.page.waitForTimeout(1500);
  await d.settle();

  say('CAST: talent 1 shows look 1 (no stars yet), with its picture and its stars; talent 2 says "tap to add LOOKS for this talent"');
  await d.page.locator('.view-btn[data-view="3x2"]').click();
  await expect.poll(() => vm(d), { timeout: 10_000 }).toBe('grid3x2');
  let c = await card(d, 0);
  say(`   talent 1: ${JSON.stringify(c)}`);
  expect(c.look, 'no stars: the FIRST look').toBe('L1');
  expect(c.painted, 'THE LOOK\'S PICTURE IS NOT ON THE CARD').toBe(true);
  expect(c.stars, 'the look\'s stars are on the card').toBe(1);
  expect(c.left, 'look 1 has no arrow back — there is no main picture').toBe(false);
  expect(c.right, 'an arrow on to look 2').toBe(true);
  expect(c.under, 'under the card: HIDE and PICK').toEqual(['HIDE', 'PICK']);
  const e = await card(d, 1);
  say(`   talent 2: ${JSON.stringify(e)}`);
  expect(e.hint, 'the words of an empty talent').toBe('tap to add LOOKS for this talent');
  expect(e.left || e.right, 'an empty talent has no arrows').toBe(false);

  say('the arrows: 1 → 2 → 3 and no further; back 3 → 2 → 1 and no further');
  const first = d.page.locator('.grid3x2-container .grid3x2-card-wrap').nth(0);
  await first.locator('.nav-arrow-right').click();
  expect((await card(d, 0)).look).toBe('L2');
  await first.locator('.nav-arrow-right').click();
  c = await card(d, 0);
  expect(c.look).toBe('L3');
  expect(c.right, 'no arrow past the last look').toBe(false);
  await first.locator('.nav-arrow-left').click();
  await first.locator('.nav-arrow-left').click();
  c = await card(d, 0);
  expect(c.look, 'back at look 1').toBe('L1');
  expect(c.left, 'and no arrow back from look 1').toBe(false);

  // A STAR MOVES ITS LOOK TO THE FRONT (the app's own rule since November: the best look is look 1,
  // and the tabs are numbered anew). So the starred look is the one the card shows — as "L1".
  say('one star on look 2: that look comes to the front and the card shows it; two stars on the last look: that one');
  const star = (vi: number, level: number) => d.page.evaluate(([v, l]) => {
    const f = (window as never as { __fh_test: { frameIds?: () => number[] } });
    void f;
    const wrap = document.querySelectorAll('.grid3x2-container .grid3x2-card-wrap')[0] as HTMLElement;
    const fid = wrap.dataset.g3fid!;
    // go to that look with the card's own arrows, then press its star of that level
    const show = () => (wrap.querySelector('.g3-look-tab')?.textContent ?? '').trim();
    let guard = 0;
    while (show() !== `L${(v as number) + 1}` && guard++ < 6) {
      const cur = parseInt(show().slice(1), 10) - 1;
      (wrap.querySelector(cur < (v as number) ? '.nav-arrow-right' : '.nav-arrow-left') as HTMLElement).click();
    }
    (document.querySelector(`.grid3x2-card-wrap[data-g3fid="${fid}"] .star-btn [data-starlevel="${l}"]`) as HTMLElement).click();
  }, [vi, level] as [number, number]);
  await star(1, 1);
  await d.page.waitForTimeout(300);
  c = await card(d, 0);
  say(`   after one star on look 2: ${JSON.stringify(c)}`);
  expect(c.look, 'the starred look stands first').toBe('L1');
  expect(c.rating, 'THE CARD DOES NOT SHOW THE STARRED LOOK (it has one star)').toBe(1);
  await star(2, 2);
  await d.page.waitForTimeout(300);
  c = await card(d, 0);
  say(`   after two stars on the last look: ${JSON.stringify(c)}`);
  expect(c.look, 'the look with two stars stands first').toBe('L1');
  expect(c.rating, 'THE CARD DOES NOT SHOW THE LOOK WITH THE MOST STARS (two)').toBe(2);
  say('   …and CAST drawn afresh (LOOKS and back) still shows the look with two stars');
  await d.page.locator('#stripBtn-ver').click();
  await expect.poll(() => vm(d), { timeout: 10_000 }).toBe('ver');
  await d.page.locator('.view-btn[data-view="3x2"]').click();
  await expect.poll(() => vm(d), { timeout: 10_000 }).toBe('grid3x2');
  expect((await card(d, 0)).rating, 'the star rule holds after leaving and coming back').toBe(2);

  say('a tap on the photo of talent 1 → LOOKS, on that talent');
  await d.page.locator('.grid3x2-container .grid3x2-card-wrap').nth(0).locator('.canvas-wrap').click({ position: { x: 60, y: 60 } });
  await expect.poll(() => vm(d), { timeout: 10_000 }).toBe('ver');
  await d.page.waitForTimeout(400);
  const onScreen = await d.page.evaluate(() => {
    const ids = (Array.from(document.querySelectorAll('#versionsScroll .frame-card[data-vfid]')) as HTMLElement[]);
    const r = ids[0].getBoundingClientRect();
    return { cards: ids.length, firstTop: Math.round(r.top), firstBottom: Math.round(r.bottom), h: window.innerHeight };
  });
  say(`   LOOKS: ${onScreen.cards} look cards, talent 1's card from ${onScreen.firstTop} to ${onScreen.firstBottom} px of ${onScreen.h}`);
  expect(onScreen.firstBottom > 0 && onScreen.firstTop < onScreen.h, 'talent 1\'s look card is on the screen').toBe(true);

  say('back in CAST: PICK under talent 3\'s card → PICK');
  await d.page.locator('.view-btn[data-view="3x2"]').click();
  await expect.poll(() => vm(d), { timeout: 10_000 }).toBe('grid3x2');
  // (pressed through the page, not with the pointer: talent 3's card stands in the second row, and its buttons lie
  //  under the test's own log strip at the foot of the window — run 954 waited five minutes for that click)
  await d.page.locator('.grid3x2-container .grid3x2-card-wrap').nth(2).locator('[data-g3pick]').evaluate((b) => (b as HTMLElement).click());
  await expect.poll(() => vm(d), { timeout: 10_000 }).toBe('grid4');
  await d.close();
});
