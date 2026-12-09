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

// UNDO TAKES BACK THE LAST THING DONE — ALSO AN ERASE (9 December, Roman).
//
// "You do 4 strokes, you erase stroke 3 with the eraser, you undo — and it
// undoes the 4th stroke. In my mind it should bring back stroke 3."
// Undo used to mean "the last line goes". Four lines here, each in its own
// place, so the eraser can pick the third and nothing else.
test('undo in the big view takes back the last thing done: an erased line comes back, redo rubs it out again', async ({ browser }) => {
  const { token } = await freshAccount();
  const desktop = await Device.open(browser, 'desktop', token);
  await desktop.newProject('Undo an erase', 2);
  await desktop.settle();

  await desktop.openBigView(0, 'floor', 0);
  await desktop.page.waitForTimeout(500);

  // A level line across the picture at a given height (0..1), drawn as a hand does.
  const line = (y: number) => desktop.page.evaluate((yy) => {
    const cvs = document.querySelector('.fs-overlay canvas') as HTMLCanvasElement | null;
    if (!cvs) throw new Error('no drawing surface in the big view');
    const r = cvs.getBoundingClientRect();
    const at = (dx: number) => ({ clientX: r.left + r.width * dx, clientY: r.top + r.height * (yy as number), bubbles: true });
    cvs.dispatchEvent(new MouseEvent('mousedown', at(0.2)));
    cvs.dispatchEvent(new MouseEvent('mousemove', at(0.4)));
    cvs.dispatchEvent(new MouseEvent('mousemove', at(0.6)));
    cvs.dispatchEvent(new MouseEvent('mousemove', at(0.8)));
    cvs.dispatchEvent(new MouseEvent('mouseup', at(0.8)));
  }, y);
  const touch = (y: number) => desktop.page.evaluate((yy) => {
    const cvs = document.querySelector('.fs-overlay canvas') as HTMLCanvasElement;
    const r = cvs.getBoundingClientRect();
    const at = { clientX: r.left + r.width * 0.5, clientY: r.top + r.height * (yy as number), bubbles: true };
    cvs.dispatchEvent(new MouseEvent('mousedown', at));
    cvs.dispatchEvent(new MouseEvent('mouseup', at));
  }, y);
  const press = (cls: string) => desktop.page.evaluate((c) => {
    const b = document.querySelector(`.fs-overlay .fs-color-row .${c}`) as HTMLElement | null;
    if (!b) throw new Error(`no .${c} in the big DRAW view`);
    b.click();
  }, cls);
  // Where the lines stand (their height on the picture, in tenths), read from the project itself.
  const heights = () => desktop.page.evaluate(() => {
    const t = (window as never as { __fh_test: { strokeHeights?: (i: number, s: string, v: number) => number[] } }).__fh_test;
    if (!t.strokeHeights) throw new Error('the simulator has no strokeHeights door');
    return t.strokeHeights(0, 'floor', 0);
  });

  say('four lines, at 0.2, 0.4, 0.6 and 0.8 of the height');
  for (const y of [0.2, 0.4, 0.6, 0.8]) { await line(y); await desktop.page.waitForTimeout(80); }
  expect(await heights(), 'the four lines').toEqual([2, 4, 6, 8]);

  say('the eraser takes the THIRD');
  await press('eraser-btn');
  await touch(0.6);
  await desktop.page.waitForTimeout(80);
  expect(await heights(), 'the eraser did not take the third line').toEqual([2, 4, 8]);
  await press('eraser-btn');                                   // (eraser off again)

  say('UNDO: the third line comes back — the fourth is not touched');
  await press('draw-undo-btn');
  expect(await heights(), 'UNDO TOOK A LINE AWAY INSTEAD OF BRINGING THE ERASED ONE BACK').toEqual([2, 4, 6, 8]);

  say('REDO: it is rubbed out again');
  await press('draw-redo-btn');
  expect(await heights(), 'redo did not rub the third line out again').toEqual([2, 4, 8]);

  say('undo again brings it back; undo once more takes the fourth line drawn');
  await press('draw-undo-btn');
  expect(await heights()).toEqual([2, 4, 6, 8]);
  await press('draw-undo-btn');
  expect(await heights(), 'the step before the erase was drawing the fourth line').toEqual([2, 4, 6]);

  await desktop.closeBigView();
  await desktop.close();
});
