// UNSENT WORK GOES UP WHEN THE APP IS OPENED AGAIN (4 December, Roman's iPhone).
//
// He drew on a photo with no signal, closed the app, opened it again with
// signal — and the drawing stayed on the phone until he drew once more, 24
// seconds later. The app knew it had unsent work; its "send now" at the start
// came before the project was back in place, and the next try was the
// 40-second tick. Roman: "once you restart the app and there is connection, it
// should send the work."
//
// Here: text written offline, the page left, the line back, the app opened
// anew — the text must be on the server within a few seconds, far inside the
// 40-second tick, and a second device must see it.
//
//     npm run t -- -g "unsent work goes up at the start"
//
// About a minute.

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 180_000 });

test('unsent work goes up at the start, not at the next tick', async ({ browser }) => {
  const { token } = await freshAccount();
  const phone = await Device.open(browser, 'desktop', token);
  const id = await phone.newProject('OWED AT THE START', 3);
  await phone.settle();
  const address = phone.page.url();

  say('phone: no signal — writes under shot 2 — the push fails, the work stays on the device');
  const markFail = await phone.mark();
  await phone.offline(true);
  await phone.writeUnder(1, 'written with no signal');
  // The app sends by itself after a pause; the test does not wait for that pause (run 867:
  // the push began only at the thirtieth second) — it asks for the push, which must fail.
  await phone.push().catch(() => { /* no line — that is the point */ });
  await phone.waitForLogAfter(markFail, 'push FAILED', 45_000);
  await phone.page.waitForTimeout(2_500);                    // the device save

  say('phone: the app is closed; the line comes back; the app is opened anew');
  await phone.page.goto('about:blank');                      // closed — it never sees the line come back
  await phone.offline(false);
  const opened = Date.now();
  await phone.page.goto(address);
  await phone.page.waitForFunction(
    () => Boolean((window as never as { __fh_test?: unknown }).__fh_test)
      && Boolean((window as never as { __fh_booted?: boolean }).__fh_booted),
    undefined, { timeout: 30_000 });

  // Far inside the 40-second tick: fifteen seconds from the opening, at most.
  await phone.page.waitForFunction(() => Array.from(document.querySelectorAll('[data-line]'))
    .some((e) => (e.textContent ?? '').includes('retry push OK')), undefined, { timeout: 15_000 });
  const took = Math.round((Date.now() - opened) / 100) / 10;
  say(`   the unsent work was on the server ${took}s after the app was opened`);
  const lines = await phone.log();
  expect(lines.some((l) => l.includes('this project has work the server has not got yet')), 'the start said it owes work').toBe(true);
  expect(took, 'well before the 40-second tick').toBeLessThan(15);

  say('a second device opens the project and has the text');
  const other = await Device.open(browser, 'ipad', token, true);
  await other.openProject(id!);
  await other.settle();
  expect((await other.read()).frames.map((f) => f.text), 'the other device has what was written offline').toContain('written with no signal');

  await phone.close();
  await other.close();
});
