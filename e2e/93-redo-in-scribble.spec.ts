// REDO IN SCRIBBLE (9 December, Roman: "let's do redo in scribble as well").
//
// Undo takes back the last thing done with the pencil over the 3x2 page; redo
// brings back what undo took, one step a press. A new stroke lets the undone
// steps go, and redo is grey whenever there is nothing to bring back. What redo
// brings back is work like any other: it reaches the server and the other device.
//
//     npm run t -- -g "redo in scribble"
//
// About a minute.

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 300_000 });

test('redo in scribble: brings back what undo took, is let go by a new stroke, and reaches the other device', async ({ browser }) => {
  const { token } = await freshAccount();
  const desktop = await Device.open(browser, 'desktop', token);
  const tablet = await Device.open(browser, 'tablet', token, true);

  const madeId = await desktop.newProject('Redo in scribble', 3);
  await tablet.openProject(madeId!);
  await Device.waitUntilTheyAgree(desktop, tablet);
  await desktop.settle();
  await tablet.settle();

  await desktop.setView('grid3x2');
  await desktop.setScribbleMode(true);

  const redoGrey = () => desktop.page.evaluate(() => {
    const b = document.querySelector('.scribble-redo-btn');
    if (!b) throw new Error('no redo button in the SCRIBBLE bar');
    return b.classList.contains('disabled');
  });
  const press = (what: 'undo' | 'redo') => desktop.page.evaluate((w) => {
    const b = document.querySelector(`.scribble-${w}-btn`) as HTMLElement | null;
    if (!b) throw new Error(`no ${w} button in the SCRIBBLE bar`);
    b.click();
  }, what);
  const pause = () => desktop.page.waitForTimeout(1300);      // a person's pause; the pencil sends a second after the hand stops

  say('three strokes on shot 1');
  expect(await redoGrey(), 'redo is grey before anything was undone').toBe(true);
  expect(await desktop.scribble(0)).toBe(1); await pause();
  expect(await desktop.scribble(0)).toBe(2); await pause();
  expect(await desktop.scribble(0)).toBe(3); await pause();
  expect(await redoGrey(), 'redo stays grey while nothing was undone').toBe(true);

  say('undo twice, redo twice: all three are back');
  await press('undo'); await press('undo');
  expect(await desktop.scribbleCount(0), 'undo took two strokes').toBe(1);
  expect(await redoGrey(), 'redo is lit after an undo').toBe(false);
  await press('redo');
  expect(await desktop.scribbleCount(0), 'redo brought one back').toBe(2);
  await press('redo');
  expect(await desktop.scribbleCount(0), 'redo brought both back').toBe(3);
  expect(await redoGrey(), 'redo is grey when everything is back').toBe(true);

  say('undo once, then a NEW stroke: the undone one is let go');
  await press('undo');
  expect(await desktop.scribbleCount(0)).toBe(2);
  expect(await desktop.scribble(0), 'the new stroke is the third').toBe(3);
  expect(await redoGrey(), 'A NEW STROKE DID NOT LET THE UNDONE ONE GO: redo is still lit').toBe(true);
  await press('redo');
  expect(await desktop.scribbleCount(0), 'a grey redo brought something back').toBe(3);
  await pause();

  say('undo, redo, and it is on the other device');
  await press('undo');
  await press('redo');
  await pause();
  await desktop.push();
  await desktop.settle();
  // The tablet is given the time a device needs to hear of it, as test 13 does
  // (run 895 looked at once and found the tablet one fetch behind: 1 stroke).
  say('tablet: waiting for all three to arrive');
  const deadline = Date.now() + 60_000;
  for (;;) {
    await tablet.nudge();
    const n = await tablet.scribbleCount(0);
    if (n === 3) break;
    if (Date.now() > deadline) throw new Error(`the tablet has ${n} scribble stroke(s) of 3 — what redo brought back did not arrive`);
    await tablet.page.waitForTimeout(1000);
  }
  expect(await desktop.scribbleCount(0), 'and the desktop still has its three').toBe(3);

  await desktop.close();
  await tablet.close();
});
