// THE ROWS MADE LEVEL, FAST — AND EXACTLY AS BEFORE (11 December, Roman's
// iPhone, 135 shots: "when I'm in NEEDS and click NOTES it takes ages till it
// appears").
//
// His log: the whole page rebuilt in 0.07 s with NEEDS and NOTES off, and the
// step that makes the cards of a row the same height took 1410 ms with them
// on — it measured a row, set a row, measured the next… and every measurement
// after a set makes the device lay the whole page out again.
//
// The new way measures all rows first and sets them afterwards. This test
// holds the two against each other on real pages: everything either of them
// writes on the page (card heights, the room for the picture, the needs and
// notes bodies, the pill, the connector line, the label) must be the same TO
// THE LETTER — after the old way, after the new way, and after the old way
// again. And it says how long each took.
//
//     npm run t -- -g "rows made level"
//
// About four minutes.

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 600_000 });

type Result = { cards: number; same: boolean; firstDifference: string | null; oldMs: number; newMs: number; needs: boolean; notes: boolean; strips: string };
type Door = { __fh_test: { heightsOldVsNew(): Result; importPicturesProject(n: string, c: number): Promise<string | null> } };

async function closeList(d: Device): Promise<void> {
  if (await d.page.locator('#projectListModal').isVisible().catch(() => false)) {
    await d.page.locator('#projectListClose').click(); await d.page.waitForTimeout(300);
  }
}
/** Press a view-bar button as a tap does. */
async function press(d: Device, id: string): Promise<void> {
  await d.page.evaluate((i) => (document.getElementById(i) as HTMLElement | null)?.click(), id);
  await d.page.waitForTimeout(900);
}
async function compare(d: Device, where: string): Promise<Result> {
  await d.page.waitForTimeout(600);
  const r = await d.page.evaluate(() => (window as never as Door).__fh_test.heightsOldVsNew());
  say(`   ${where} — ${r.cards} cards, strips ${r.strips || 'none'}, NEEDS ${r.needs ? 'on' : 'off'}, NOTES ${r.notes ? 'on' : 'off'}: old way ${r.oldMs} ms · new way ${r.newMs} ms · ${r.same ? 'the same to the letter' : 'DIFFERENT'}`);
  expect(r.same, `THE NEW WAY SETS SOMETHING ELSE THAN THE OLD WAY (${where}):\n${r.firstDifference}`).toBe(true);
  expect(r.cards, `${where}: there are cards on the page`).toBeGreaterThan(0);
  return r;
}

test('rows made level: a storyboard of 135 shots on the desktop — every mix of strips, NEEDS and NOTES', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'desktop', token);
  await d.page.evaluate(() => (window as never as Door).__fh_test.importPicturesProject('Level 135', 135));
  await d.settle(); await closeList(d);

  await d.setView('both');
  await compare(d, 'shot + versions');
  await d.showNeeds();
  await compare(d, 'shot + versions + NEEDS');
  await d.showNotes();
  const all = await compare(d, 'shot + versions + NEEDS + NOTES');
  // (the old way lays the page out again for every row; with 135 rows that is felt even on the Mac)
  if (all.oldMs > 150) expect(all.newMs * 2, `THE NEW WAY IS NOT FASTER: old ${all.oldMs} ms, new ${all.newMs} ms`).toBeLessThan(all.oldMs);
  await press(d, 'needsStripBtn');
  await compare(d, 'shot + versions + NOTES');
  await d.setView('main');
  await compare(d, 'shot alone + NOTES');
  await d.showNeeds();
  await compare(d, 'shot alone + NEEDS + NOTES');
  await press(d, 'stripBtn-floor');
  await compare(d, 'with a third strip switched on');
  await d.close();
});

test('rows made level: the iPhone held sideways, 135 shots — shot + NOTES, then shot + NEEDS (Roman\'s case)', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'phone', token, false, { phone: { width: 693, height: 320 } });
  await d.page.evaluate(() => (window as never as Door).__fh_test.importPicturesProject('Level phone', 135));
  await d.settle(); await closeList(d);
  await d.setView('main');
  const alone = await compare(d, 'shot alone');
  // The phone held sideways takes two columns at most: versions off first, then NOTES.
  // (Whatever the buttons make of it is compared — this test is about the heights,
  // not about which columns a phone allows; the desktop test has every mix.)
  if (alone.strips.includes('ver')) await press(d, 'stripBtn-ver');
  await press(d, 'notesStripBtn');
  await compare(d, 'NOTES pressed');
  await press(d, 'notesStripBtn');
  await press(d, 'needsStripBtn');
  await compare(d, 'NOTES pressed again, NEEDS pressed');
  await press(d, 'notesStripBtn');
  await compare(d, 'NOTES pressed once more');
  say('upright: NEEDS alone on the page');
  await d.page.setViewportSize({ width: 320, height: 693 });
  await d.page.waitForTimeout(2500);
  await compare(d, 'upright, after the turn');
  await press(d, 'needsStripBtn');
  await compare(d, 'upright, NEEDS pressed');
  await d.close();
});

test('rows made level: the iPad, an upright project and a fitting', async ({ browser }) => {
  const { token } = await freshAccount();
  const ipad = await Device.open(browser, 'ipad', token, true);
  await ipad.newProject('Level iPad', 40);
  await ipad.settle(); await closeList(ipad);
  await ipad.setView('both');
  await ipad.showNeeds();
  await ipad.showNotes();
  await compare(ipad, 'iPad: shot + versions + NEEDS + NOTES');
  await ipad.close();

  const d = await Device.open(browser, 'desktop', token);
  await d.newProjectOfKind('Level upright', 'portrait', 30);
  await d.settle(); await closeList(d);
  await d.setView('both');
  await compare(d, 'upright project: shot + versions');
  await d.showNeeds();
  await d.showNotes();
  await compare(d, 'upright project: shot + versions + NEEDS + NOTES');
  await d.setView('main');
  await compare(d, 'upright project: shot alone + NEEDS + NOTES');

  await d.newProjectOfKind('Level fitting', 'fitting', 30);
  await d.settle(); await closeList(d);
  await compare(d, 'a fitting as it opens');
  await d.setView('both');
  await compare(d, 'a fitting: two strips');
  await d.close();
});
