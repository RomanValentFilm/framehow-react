// REDO IN THE BIG DRAW VIEW (7 December, Roman: "we have undo, but no redo").
//
// Undo takes the last line away; redo brings back what undo took, one line per
// press. The lines taken away are kept only while they can be put back as they
// were — a new line lets them go. Redo is grey whenever there is nothing to
// bring back. And what redo brings back is work like any other: it reaches the
// server and the other device.
//
//     npm run t -- -g "redo in the big view"
//
// About a minute.

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 300_000 });

test('redo in the big view: brings back what undo took, is let go by a new line, and reaches the other device', async ({ browser }) => {
  const { token } = await freshAccount();
  const desktop = await Device.open(browser, 'desktop', token);
  const ipad = await Device.open(browser, 'ipad', token);

  const id = await desktop.newProject('Redo in the big view', 2);
  expect(id, 'the project has a place on the server').toBeTruthy();
  await desktop.settle();

  const redoGrey = () => desktop.page.evaluate(() => {
    const b = document.querySelector('.fs-overlay .fs-color-row .draw-redo-btn');
    if (!b) throw new Error('no redo button in the big DRAW view');
    return b.classList.contains('disabled');
  });
  const press = (what: 'undo' | 'redo') => desktop.page.evaluate((w) => {
    const b = document.querySelector(`.fs-overlay .fs-color-row .draw-${w}-btn`) as HTMLElement | null;
    if (!b) throw new Error(`no ${w} button in the big DRAW view`);
    b.click();
  }, what);

  say('desktop: the big view on SKETCH, three lines');
  await desktop.openBigView(0, 'floor', 0);
  expect(await redoGrey(), 'redo is grey in a view just opened').toBe(true);
  expect(await desktop.strokeInOpenBigView(0, 'floor', 0)).toBe(1);
  expect(await desktop.strokeInOpenBigView(0, 'floor', 0)).toBe(2);
  expect(await desktop.strokeInOpenBigView(0, 'floor', 0)).toBe(3);
  expect(await redoGrey(), 'redo stays grey while nothing was undone').toBe(true);

  say('undo twice, redo twice: all three are back');
  await press('undo');
  await press('undo');
  expect(await desktop.strokes(0, 'floor', 0), 'undo took two lines').toBe(1);
  expect(await redoGrey(), 'redo is lit after an undo').toBe(false);
  await press('redo');
  expect(await desktop.strokes(0, 'floor', 0), 'redo brought one back').toBe(2);
  await press('redo');
  expect(await desktop.strokes(0, 'floor', 0), 'redo brought both back').toBe(3);
  expect(await redoGrey(), 'redo is grey when everything is back').toBe(true);

  say('undo once, then a NEW line: the undone line is let go');
  await press('undo');
  expect(await desktop.strokes(0, 'floor', 0)).toBe(2);
  expect(await desktop.strokeInOpenBigView(0, 'floor', 0), 'the new line is the third').toBe(3);
  await desktop.page.waitForTimeout(100);
  expect(await redoGrey(), 'A NEW LINE DID NOT LET THE UNDONE ONE GO: redo is still lit').toBe(true);
  await press('redo');
  expect(await desktop.strokes(0, 'floor', 0), 'a grey redo brought something back').toBe(3);

  say('undo, redo, close: what redo brought back is on the other device');
  await press('undo');
  await press('redo');
  await desktop.closeBigView();
  await desktop.push();
  await desktop.settle();
  await ipad.openProject(id!);
  await ipad.settle();
  expect(await ipad.strokes(0, 'floor', 0), 'the iPad has all three lines').toBe(3);

  await desktop.close();
  await ipad.close();
});
