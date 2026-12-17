// A FITTING'S BAR AND ITS CAST (17 December 2026, Roman) — step 1a of docs/fitting-plan-17dec.md.
//
//   · the bar reads   GROUP — CAST · LOOKS · PICK — PHOTOS   and nothing else
//     (TALENTS, REFS, NOTES and the gallery's CLOSE are parked, not removed)
//   · CAST has TWO cards in a row; on a wide screen each is as wide as if there
//     were three (32 % of the width) and the pair sits in the middle
//   · the padding is 1 % (sides, top, between the cards)
//   · under a card only HIDE and PICK are left
//   · "+ NEW" has its own place after the last card and adds a talent
//   · a storyboard opened afterwards has its own bar and three in a row again
//
//     npm run t -- -g "fitting cast"

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 300_000 });

const clearTheWay = async (d: Device) => {
  for (const sel of ['#projectListClose', '#accountCancel']) {
    const b = d.page.locator(sel);
    if (await b.isVisible().catch(() => false)) await b.click();
  }
};
const barWords = (d: Device) => d.page.evaluate(() => Array.from(document.querySelectorAll('.view-bar button'))
  .filter((b) => { const r = (b as HTMLElement).getBoundingClientRect(); return r.width > 0 && r.height > 0; })
  .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
  .map((b) => (b.textContent ?? '').trim()));
const grid = (d: Device) => d.page.evaluate(() => {
  const c = document.querySelector('.grid3x2-container') as HTMLElement;
  const cards = Array.from(c.querySelectorAll('.grid3x2-card-wrap')).map((e) => e.getBoundingClientRect());
  const cr = c.getBoundingClientRect();
  const firstRow = cards.filter((r) => Math.abs(r.top - cards[0].top) < 4);
  return {
    vw: window.innerWidth, cards: cards.length, inFirstRow: firstRow.length,
    cardW: Math.round(cards[0].width), left: Math.round(firstRow[0].left - cr.left), right: Math.round(cr.right - firstRow[firstRow.length - 1].right),
    gap: firstRow.length > 1 ? Math.round(firstRow[1].left - firstRow[0].right) : 0,
    top: Math.round(cards[0].top - cr.top),
    underFirst: Array.from(c.querySelectorAll('.grid3x2-card-wrap')[0].querySelectorAll('.act-btn, .act-new-shot'))
      .filter((b) => { const r = (b as HTMLElement).getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map((b) => (b.textContent ?? '').trim()),
    quick: Array.from(c.querySelectorAll('.g3-quick-btns')).filter((b) => (b as HTMLElement).getBoundingClientRect().height > 0).length,
    pageLines: Array.from(c.querySelectorAll('.grid3x2-page-sep')).filter((b) => getComputedStyle(b).display !== 'none').length,
    newTile: !!c.querySelector('.g3-new-tile'),
  };
});

test('fitting cast: the bar GROUP — CAST · LOOKS · PICK — PHOTOS, two cards in a row, 1 % padding, + NEW', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'desktop', token);          // 1440 × 900

  say('a fitting of 8 talents, in CAST');
  await d.newProjectOfKind('CAST OF EIGHT', 'fitting', 8);
  await d.settle();
  await clearTheWay(d);
  await d.setView('grid3x2');
  await expect(d.page.locator('.grid3x2-container')).toBeVisible();

  const words = await barWords(d);
  say(`   the bar: ${words.join(' · ')}`);
  expect(words, 'THE BAR OF A FITTING').toEqual(['GROUP', 'CAST', 'LOOKS', 'PICK', 'PHOTOS']);

  const g = await grid(d);
  say(`   screen ${g.vw} px: ${g.inFirstRow} in a row, card ${g.cardW} px, left ${g.left}, between ${g.gap}, right ${g.right}, top ${g.top}; under a card: ${g.underFirst.join(' ') || '—'}`);
  expect(g.inFirstRow, 'TWO IN A ROW').toBe(2);
  expect(Math.abs(g.cardW - g.vw * 0.32), 'on a wide screen a card is as wide as if there were three (32 %)').toBeLessThanOrEqual(3);
  expect(Math.abs(g.gap - g.vw * 0.01), 'between the cards: 1 %').toBeLessThanOrEqual(2);
  expect(Math.abs(g.top - g.vw * 0.01), 'top: 1 %').toBeLessThanOrEqual(2);
  expect(Math.abs(g.left - g.right), 'the pair sits in the middle').toBeLessThanOrEqual(3);
  expect(g.underFirst, 'under a card only HIDE and PICK').toEqual(['HIDE', 'PICK']);
  expect(g.quick, 'no small buttons above a card').toBe(0);
  expect(g.pageLines, 'no page line in a fitting').toBe(0);
  expect(g.newTile, 'the + NEW place is there').toBe(true);

  say('+ NEW adds a talent after the last one');
  await d.page.locator('#g3NewTalentBtn').scrollIntoViewIfNeeded();
  await d.page.locator('#g3NewTalentBtn').click();
  await expect.poll(async () => (await grid(d)).cards, { timeout: 10_000 }).toBe(9);

  say('the + NEW place is level with the card beside it, its button a quarter of a card');
  await d.page.locator('.grid3x2-container').evaluate((c) => c.scrollIntoView());
  const lvl = await d.page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.grid3x2-card-wrap .frame-card')).map((e) => e.getBoundingClientRect());
    const t = (document.querySelector('.g3-new-tile') as HTMLElement).getBoundingClientRect();
    const b = (document.querySelector('.g3-new-btn') as HTMLElement).getBoundingClientRect();
    const sameRow = cards.find((r) => Math.abs(r.top - t.top) < 6);
    return { tileTop: Math.round(t.top), tileH: Math.round(t.height), cardH: Math.round(cards[0].height), beside: !!sameRow, btnH: Math.round(b.height),
             btnMid: Math.round(b.top + b.height / 2), tileMid: Math.round(t.top + t.height / 2) };
  });
  say(`   + NEW place ${lvl.tileH} px tall (a card: ${lvl.cardH}), beside a card: ${lvl.beside}, button ${lvl.btnH} px`);
  expect(lvl.beside, 'with 9 cards the + NEW place stands BESIDE the ninth, in the same row').toBe(true);
  expect(Math.abs(lvl.tileH - lvl.cardH), 'the place is as tall as a card').toBeLessThanOrEqual(2);
  expect(Math.abs(lvl.btnMid - lvl.tileMid), 'the button sits in the middle of its place').toBeLessThanOrEqual(2);
  expect(Math.abs(lvl.btnH - lvl.cardH / 2), 'the button is half a card high (a quarter of its area)').toBeLessThanOrEqual(3);

  const reds = () => d.page.evaluate(() => Array.from(document.querySelectorAll('.view-bar button.active'))
    .filter((b) => (b as HTMLElement).getBoundingClientRect().width > 0).map((b) => (b.textContent ?? '').trim()));
  const shown = (sel: string) => d.page.evaluate((q) => Array.from(document.querySelectorAll(q))
    .filter((e) => { const r = (e as HTMLElement).getBoundingClientRect(); return r.width > 0 && r.height > 0; }).length, sel);
  say('ONE red button: CAST in CAST, LOOKS in LOOKS, PICK in PICK — and no main card in LOOKS or PICK');
  expect(await reds(), 'in CAST').toEqual(['CAST']);
  await d.page.locator('#stripBtn-ver').click();
  await expect.poll(reds, { timeout: 10_000 }).toEqual(['LOOKS']);
  expect(await shown('#mainScroll .frame-card[data-mfid]'), 'THE MAIN (TALENTS) STRIP IS SHOWN IN LOOKS').toBe(0);
  expect(await shown('.frame-card[data-vfid]'), 'the look cards are there').toBeGreaterThan(0);
  await d.page.locator('.view-btn[data-view="grid4"]').click();
  await expect.poll(reds, { timeout: 10_000 }).toEqual(['PICK']);
  expect(await shown('.g4-main'), 'A MAIN CARD IS SHOWN IN PICK').toBe(0);
  expect(await shown('.g4-talent-name'), 'each talent has its name above its looks').toBe(9);
  expect(await shown('#vbOffBtn'), 'PICK has no CLOSE button').toBe(0);
  await d.page.locator('.view-btn[data-view="3x2"]').click();
  await expect.poll(reds, { timeout: 10_000 }).toEqual(['CAST']);

  say('upright (820 × 1180): two in a row, filling the width');
  await d.page.setViewportSize({ width: 820, height: 1180 });
  await d.page.waitForTimeout(700);            // (today a turn upright still leaves the grid — step 1b changes that; so ask for it again)
  await d.setView('grid3x2');
  await d.page.waitForTimeout(400);
  const u = await grid(d);
  say(`   screen ${u.vw} px: ${u.inFirstRow} in a row, card ${u.cardW} px, left ${u.left}, between ${u.gap}, right ${u.right}`);
  expect(u.inFirstRow, 'TWO IN A ROW, upright').toBe(2);
  expect(Math.abs(u.cardW - (u.vw * 0.97) / 2), 'two cards fill the width (minus 3 × 1 %)').toBeLessThanOrEqual(10);
  await d.page.setViewportSize({ width: 1440, height: 900 });
  await d.page.waitForTimeout(700);

  say('a storyboard opened afterwards: its own bar, three in a row');
  await d.newProjectOfKind('BOARD AFTER', 'landscape', 7);
  await d.settle();
  await clearTheWay(d);
  await d.setView('grid3x2');
  await expect(d.page.locator('.grid3x2-container')).toBeVisible();
  const w2 = await barWords(d);
  say(`   the bar: ${w2.join(' · ')}`);
  expect(w2, 'a storyboard\'s bar is its own again').toEqual(expect.arrayContaining(['GROUP', 'SETUPS', '3×2VIEW', 'SORT BY', 'LIBRARY']));
  expect(w2).not.toContain('CAST');
  expect(w2).not.toContain('PHOTOS');
  const g2 = await grid(d);
  expect(g2.inFirstRow, 'a storyboard has three in a row').toBe(3);
  expect(g2.pageLines, 'and its page line after six').toBe(1);
  expect(g2.newTile, 'no + NEW place in a storyboard').toBe(false);
  await d.close();
});
