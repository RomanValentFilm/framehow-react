// DELETE WHILE THE MAIN CARD IS CROSS-SWIPED (30 November, Roman).
//
// "i just discovered that i cannot delete a version when in cross-swipe...
// the box came i pressed delete and re-confirmed it" — and the version stayed.
//
// The card was showing the LAST version. DELETE took it out of the list but
// left the card's pointer one past the end; drawing the card threw, so the
// screen stayed as it was and the deletion was not sent until some other
// change carried it. The big view's own Delete never told the server at all.
//   · the last version, deleted on the cross-swiped card: the card shows the
//     one before, the deletion is sent at once, the other device loses it too
//   · a version in the middle: the card shows the one that slid into its place
//   · Delete in the big view: sent, and gone on the other device
//
//     npm run t -- -g "while cross-swiped"
//
// About three minutes.

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 300_000 });

const PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAe0lEQVR4nO3PUQkAIBTAwJfGAPav'
  + 'YR9D+HEIgwW4zVn764YLGtCCBrSgAS1oQAsa0IIGtKABLWhACxrQgga0oAEtaEALGtCCBrSgAS1o'
  + 'QAsa0IIGtKABLWhACxrQgga0oAEtaEALGtCCBrSgAS1oQAsa0IIGtKABLXjsAvoi0Q8CaWIRAAAA'
  + 'AElFTkSuQmCC';

type Whole = { shots: Array<{ versions: Record<string, Array<{ label: string; picture: boolean }>> }> };
const versOf = async (d: Device, shot: number) =>
  ((JSON.parse(await d.whole()) as Whole).shots[shot]?.versions.ver ?? []).map((v) => `${v.label}${v.picture ? '●' : '○'}`).join(' ');
const clearTheWay = async (d: Device) => {
  for (const sel of ['#projectListClose', '#accountCancel']) {
    const b = d.page.locator(sel);
    if (await b.isVisible().catch(() => false)) await b.click();
  }
};
/** The other device, picked up and looked at until it shows this (or 90 s pass). */
const comesToShow = async (d: Device, shot: number, want: string, why: string) => {
  const until = Date.now() + 90_000;
  while ((await versOf(d, shot)) !== want && Date.now() < until) {
    await d.nudge();
    await d.page.waitForTimeout(1500);
  }
  expect(await versOf(d, shot), why).toBe(want);
};
/** The tab the main card marks as the one on show. */
const tabOnShow = (d: Device) =>
  d.page.locator('#mainScroll .frame-card[data-mfid]').first().locator('.vtab.active').textContent();

test('delete while cross-swiped: the version goes, the card shows the next one, the deletion is sent — on both devices', async ({ browser }) => {
  const { token } = await freshAccount();
  const desktop = await Device.open(browser, 'desktop', token);
  const pid = await desktop.newProject('CROSS DELETE', 2);
  await desktop.settle();
  await clearTheWay(desktop);
  const ipad = await Device.open(browser, 'ipad', token, true);
  await ipad.openProject(pid!);
  await ipad.settle();
  await clearTheWay(ipad);

  say('desktop: four pictures on VERSN of shot 1, three on shot 2 — both devices have them');
  await desktop.uploadPictures(0, 'ver', [PICTURE, PICTURE, PICTURE, PICTURE]);
  await desktop.page.waitForTimeout(3000);
  await desktop.uploadPictures(1, 'ver', [PICTURE, PICTURE, PICTURE]);
  await desktop.page.waitForTimeout(3000);
  await desktop.push();
  await desktop.settle();
  expect(await versOf(desktop, 0)).toBe('v1● v2● v3● v4●');
  expect(await versOf(desktop, 1)).toBe('v1● v2● v3●');
  await comesToShow(ipad, 0, 'v1● v2● v3● v4●', 'the iPad has four versions on shot 1');
  await comesToShow(ipad, 1, 'v1● v2● v3●', 'the iPad has three versions on shot 2');

  // ── 1. THE LAST VERSION — Roman's case ──────────────────────────────────
  say('desktop: MAIN view, the card of shot 1 cross-swiped to its LAST version (v4)');
  await desktop.setView('main');
  await desktop.crossShow(0, 3);
  expect(await desktop.cardShowing(0)).toBe('ver 4');
  expect(await tabOnShow(desktop)).toBe('v4');

  let mark = await desktop.mark();
  await desktop.deleteOnMainCard(0);

  expect(await desktop.versionLabels(0, 'ver'), 'THE VERSION STAYED (Roman, 30 Nov)').toEqual(['v1', 'v2', 'v3']);
  expect(await desktop.cardShowing(0), 'THE CARD POINTS PAST THE END — it must show the version before').toBe('ver 3');
  expect(await tabOnShow(desktop), 'THE SCREEN WAS NOT REDRAWN — the card still shows the deleted version').toBe('v3');
  await desktop.waitForLogAfter(mark, 'deletions sent: version', 60_000);
  await desktop.settle();

  say('the iPad loses it too');
  await comesToShow(ipad, 0, 'v1● v2● v3●', 'THE DELETED VERSION IS STILL ON THE IPAD');

  // ── 2. A VERSION IN THE MIDDLE ──────────────────────────────────────────
  say('desktop: the card cross-swiped to v2 of three; DELETE — the card shows what slid into its place');
  await desktop.nudge();
  await desktop.crossShow(0, 1);
  expect(await desktop.cardShowing(0)).toBe('ver 2');
  mark = await desktop.mark();
  await desktop.deleteOnMainCard(0);
  expect(await desktop.versionLabels(0, 'ver')).toEqual(['v1', 'v2']);
  expect(await desktop.cardShowing(0)).toBe('ver 2');
  expect(await tabOnShow(desktop)).toBe('v2');
  await desktop.waitForLogAfter(mark, 'deletions sent: version', 60_000);
  await desktop.settle();
  await comesToShow(ipad, 0, 'v1● v2●', 'the iPad has two versions left on shot 1');

  // ── 3. DELETE IN THE BIG VIEW ───────────────────────────────────────────
  say('desktop: the big view on shot 2 version 3; Hide → DELETE — the server is told');
  await desktop.nudge();
  await desktop.openBigViewWithButtons(1, 'ver', 2);
  mark = await desktop.mark();
  await desktop.deleteInBigView();
  await desktop.closeBigView();
  expect(await desktop.versionLabels(1, 'ver')).toEqual(['v1', 'v2']);
  await desktop.waitForLogAfter(mark, 'deletions sent: version', 60_000);
  await desktop.settle();
  await comesToShow(ipad, 1, 'v1● v2●', 'THE VERSION DELETED IN THE BIG VIEW IS STILL ON THE IPAD');

  say('and after one more round nothing has come back on the desktop');
  await desktop.nudge();
  await desktop.page.waitForTimeout(12_000);
  await desktop.settle();
  expect(await versOf(desktop, 0), 'A DELETED VERSION CAME BACK on shot 1').toBe('v1● v2●');
  expect(await versOf(desktop, 1), 'A DELETED VERSION CAME BACK on shot 2').toBe('v1● v2●');

  await desktop.close();
  await ipad.close();
});
