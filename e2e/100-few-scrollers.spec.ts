// ONLY THE CARDS NEAR THE SCREEN SCROLL INSIDE THEMSELVES (13 December, Roman's
// iPad: three or four columns with NEEDS took one to three seconds at every tap;
// measured: the page itself was free, the iPad was putting it together — a
// scrolling layer of the system for every box in every needs card).
//
// A needs / notes card more than a screen away is held still; the ones near the
// screen scroll inside as always; a card that comes near is let go in time. On
// a computer (no touch) nothing changes.
//
//     npm run t -- -g "near the screen scroll"

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 240_000 });

type Card = { near: boolean; tables: string; body: string };

async function card(d: Device, column: 'needs' | 'notes', which: 'first' | 'last'): Promise<Card> {
  return d.page.evaluate(([col, w]) => {
    const all = document.querySelectorAll(col === 'needs' ? '#needsScroll .needs-card' : '#notesScroll .notes-card');
    const c = all[w === 'first' ? 0 : all.length - 1] as HTMLElement | undefined;
    if (!c) throw new Error(`no ${col} card on the page`);
    const tables = c.querySelector(col === 'needs' ? '.needs-tables' : '.notes-body') as HTMLElement | null;
    const body = c.querySelector(col === 'needs' ? '.needs-body' : '.notes-body') as HTMLElement | null;
    return { near: c.classList.contains('fh-near'),
      tables: tables ? getComputedStyle(tables).overflowX : '?', body: body ? getComputedStyle(body).overflowY : '?' };
  }, [column, which] as [string, string]);
}

test('only the cards near the screen scroll inside themselves; on a computer nothing changes', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'desktop', token);
  await d.newProject('Few scrollers', 40);
  await d.settle();
  if (await d.page.locator('#projectListModal').isVisible().catch(() => false)) {
    await d.page.locator('#projectListClose').click(); await d.page.waitForTimeout(300);
  }
  await d.showNeeds();
  await d.showNotes();
  await d.page.waitForTimeout(600);

  say('a computer: no card is held still (the switch is off without touch)');
  const touch = await d.page.evaluate(() => document.documentElement.classList.contains('fh-few-scrollers'));
  say(`   the app took this device for ${touch ? 'a touch device' : 'a computer'}`);
  if (!touch) {
    const last = await card(d, 'needs', 'last');
    expect(last.tables, 'ON A COMPUTER A FAR NEEDS CARD NO LONGER SCROLLS').toBe('auto');
  }

  say('as a touch device (switched on by hand here): the first card scrolls, the last is held still');
  await d.page.evaluate(() => { window.scrollTo(0, 0); document.documentElement.classList.add('fh-few-scrollers'); });
  await d.page.waitForTimeout(500);
  for (const col of ['needs', 'notes'] as const) {
    const first = await card(d, col, 'first');
    const last = await card(d, col, 'last');
    say(`   ${col}: first card ${first.near ? 'near' : 'FAR'} (${first.tables}/${first.body}) · last card ${last.near ? 'NEAR' : 'far'} (${last.tables}/${last.body})`);
    expect(first.near, `${col}: the first card is near the screen`).toBe(true);
    expect(first.body, `${col}: A CARD ON SCREEN DOES NOT SCROLL INSIDE`).toBe('auto');
    expect(last.near, `${col}: the last card is far from the screen`).toBe(false);
    expect(last.body, `${col}: A CARD FAR AWAY IS NOT HELD STILL`).toBe('hidden');
  }

  say('the page goes to the end: the last card is let go, the first is held still');
  await d.page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await d.page.waitForTimeout(600);
  const lastNow = await card(d, 'needs', 'last');
  const firstNow = await card(d, 'needs', 'first');
  expect(lastNow.near, 'the last card is near now').toBe(true);
  expect(lastNow.tables, 'A CARD THAT CAME NEAR STILL DOES NOT SCROLL INSIDE').toBe('auto');
  expect(firstNow.body, 'the first card, now far, is held still').toBe('hidden');

  say('after a redraw (NOTES off and on) it is the same');
  await d.page.evaluate(() => document.getElementById('notesStripBtn')!.click());
  await d.page.waitForTimeout(500);
  await d.page.evaluate(() => document.getElementById('notesStripBtn')!.click());
  await d.page.waitForTimeout(700);
  const after = await d.page.evaluate(() => {
    const all = Array.from(document.querySelectorAll('#needsScroll .needs-card')) as HTMLElement[];
    const near = all.filter((c) => c.classList.contains('fh-near'));
    const bodyOf = (c: HTMLElement) => getComputedStyle(c.querySelector('.needs-body') as HTMLElement).overflowY;
    return { all: all.length, near: near.length,
      nearScroll: near.every((c) => bodyOf(c) === 'auto'),
      farHeld: all.filter((c) => !c.classList.contains('fh-near')).every((c) => bodyOf(c) === 'hidden') };
  });
  say(`   after the redraw: ${after.near} of ${after.all} needs cards near the screen`);
  expect(after.near, 'AFTER A REDRAW NO CARD IS LET SCROLL').toBeGreaterThan(0);
  expect(after.near, 'after a redraw the far cards are held still').toBeLessThan(after.all);
  expect(after.nearScroll, 'AFTER A REDRAW A CARD NEAR THE SCREEN DOES NOT SCROLL INSIDE').toBe(true);
  expect(after.farHeld, 'after a redraw a far card is not held still').toBe(true);
  await d.waitForLog('card(s) near the screen scroll inside themselves', 5_000);
  await d.close();
});
