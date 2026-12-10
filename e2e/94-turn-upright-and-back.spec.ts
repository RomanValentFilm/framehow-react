// TURNING THE iPAD UPRIGHT IN 3x2 AND BACK DRAWS NOTHING (9 December, Roman's iPad,
// a project of 117 shots: "it does [stay on the shot], but it's super slow").
//
// His log: the turn to upright drew the two strips under the notice "Please
// rotate the screen…" (1.4 s frozen), and the turn back drew 3x2 again (2.7 s).
// His idea: do not draw what lies under the notice unless the person stays.
//
//   · turned back while the notice is up → 3x2 was never left, NO redraw at all.
//   · a tap on the notice → the two strips, the same shot on screen; turning
//     back KEEPS the strips (the view has changed — Roman, 9 Dec).
//   · five seconds without a tap → the two strips, the notice gone; the same.
//
//     npm run t -- -g "upright and back"
//
// About a minute.

import { test, expect } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 240_000 });

const WIDE = { width: 1180, height: 820 };
const UPRIGHT = { width: 820, height: 1180 };

async function start(browser: Parameters<typeof Device.open>[0]) {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'desktop', token);
  await d.page.setViewportSize(WIDE);
  await d.newProjectOfKind('UPRIGHT AND BACK', 'landscape', 15);
  await d.settle();
  if (await d.page.locator('#projectListModal').isVisible()) {
    await d.page.locator('#projectListClose').click(); await d.page.waitForTimeout(300);
  }
  await d.setView('grid3x2'); await d.page.waitForTimeout(600);
  // shot 10 in the middle of the screen
  const fid = await d.page.evaluate(() => {
    const all = Array.from(document.querySelectorAll('#overviewScroll .grid3x2-card-wrap[data-g3fid]')) as HTMLElement[];
    all[9].scrollIntoView({ block: 'center' });
    return all[9].dataset.g3fid!;
  });
  await d.page.waitForTimeout(700);   // the app notes the middle card as the page comes to rest
  // THE PAGE IS QUIET FIRST (run 901: one redraw fell into the turn — the new
  // project's own save coming back, or the turn? Now it cannot be the save).
  let last = -1;
  for (let i = 0; i < 20; i++) {
    const n = await redraws(d);
    if (n === last) break;
    last = n; await d.page.waitForTimeout(2000);
  }
  return { d, fid };
}
const redraws = (d: Device) => d.page.evaluate(() => (window as never as { __fh_redraws?: number }).__fh_redraws ?? 0);
const whoDrew = (d: Device) => d.page.evaluate(() => ((window as never as { __fh_redrawWho?: string[] }).__fh_redrawWho ?? []).slice(-3).join(' | '));
async function appSays(d: Device, n = 14): Promise<void> { for (const l of (await d.log()).slice(0, n).reverse()) say(`   app: ${l.trim().slice(0, 200)}`); }
const noticeUp = (d: Device) => d.page.evaluate(() => document.getElementById('g3RotateMsg')!.classList.contains('show'));
async function inSight(d: Device, sel: string): Promise<{ ok: boolean; top: number; vh: number }> {
  return d.page.evaluate((q) => {
    const el = (Array.from(document.querySelectorAll(q)) as HTMLElement[]).find((e) => !!e.offsetParent);
    if (!el) return { ok: false, top: 9999, vh: window.innerHeight };
    const r = el.getBoundingClientRect();
    const mid = r.top + r.height / 2;
    return { ok: mid > 0 && mid < window.innerHeight, top: Math.round(r.top), vh: window.innerHeight };
  }, sel);
}

test('upright and back in 3x2: turned back while the notice is up, nothing is drawn again', async ({ browser }) => {
  const { d, fid } = await start(browser);
  const before = await redraws(d);
  say('3x2 on an iPad, shot 10 in the middle; turning upright');
  await d.page.setViewportSize(UPRIGHT);
  await d.page.waitForTimeout(1500);
  expect(await noticeUp(d), 'THE NOTICE IS NOT UP after the turn to upright').toBe(true);
  expect(await d.viewMode(), 'THE VIEW WAS SWITCHED UNDER THE NOTICE').toBe('grid3x2');
  say(`   notice up, view still ${await d.viewMode()}, redraws since the turn: ${(await redraws(d)) - before} (the last three redraws were asked for by: ${await whoDrew(d)})`);
  await appSays(d);
  expect((await redraws(d)) - before, 'THE PAGE WAS DRAWN UNDER THE NOTICE').toBe(0);
  say('turning back');
  await d.page.setViewportSize(WIDE);
  await d.page.waitForTimeout(1800);
  expect(await noticeUp(d), 'THE NOTICE STAYED after turning back').toBe(false);
  expect(await d.viewMode()).toBe('grid3x2');
  expect((await redraws(d)) - before, 'TURNING THERE AND BACK DREW THE PAGE AGAIN').toBe(0);
  const c = await inSight(d, `#overviewScroll .grid3x2-card-wrap[data-g3fid="${fid}"]`);
  say(`   back in 3x2 with 0 redraws; shot 10 at ${c.top} px of ${c.vh}`);
  expect(c.ok, `SHOT 10 IS NOT ON SCREEN after there and back (top ${c.top} of ${c.vh})`).toBe(true);
  say('and seven seconds later nothing has happened behind the back (the five seconds are forgotten)');
  await d.page.waitForTimeout(5500);
  expect(await d.viewMode(), 'THE FORGOTTEN FIVE SECONDS SWITCHED THE VIEW IN LANDSCAPE').toBe('grid3x2');
  expect((await redraws(d)) - before).toBe(0);
  await d.close();
});

test('upright and back in 3x2: a tap on the notice gives the two strips, turning back keeps them', async ({ browser }) => {
  const { d, fid } = await start(browser);
  await d.page.setViewportSize(UPRIGHT);
  await d.page.waitForTimeout(1200);
  expect(await d.viewMode()).toBe('grid3x2');
  say('upright, the notice is tapped');
  await d.page.locator('#g3RotateMsg.show').click();
  await d.page.waitForTimeout(1800);
  expect(await noticeUp(d), 'THE NOTICE STAYED after the tap').toBe(false);
  expect(await d.viewMode(), 'NO STRIPS after the tap on the notice').toBe('both');
  const c = await inSight(d, `#mainScroll .frame-card[data-mfid="${fid}"]`);
  say(`   the two strips; shot 10 at ${c.top} px of ${c.vh}`);
  await appSays(d, 18);
  expect(c.ok, `SHOT 10 IS NOT ON SCREEN in the strips (top ${c.top} of ${c.vh})`).toBe(true);
  say('turning back: the strips are the view now, they stay (Roman, 9 Dec)');
  await d.page.setViewportSize(WIDE);
  await d.page.waitForTimeout(1800);
  expect(await d.viewMode(), 'TURNING BACK BROUGHT 3x2 BY ITSELF after the strips had come').toBe('both');
  const c2 = await inSight(d, `#mainScroll .frame-card[data-mfid="${fid}"]`);
  say(`   still the strips in landscape; shot 10 at ${c2.top} px of ${c2.vh}`);
  expect(c2.ok, `SHOT 10 IS NOT ON SCREEN in the strips in landscape (top ${c2.top} of ${c2.vh})`).toBe(true);
  await d.close();
});

test('upright and back in 3x2: five seconds without a tap give the two strips', async ({ browser }) => {
  const { d, fid } = await start(browser);
  await d.page.setViewportSize(UPRIGHT);
  await d.page.waitForTimeout(3000);
  expect(await d.viewMode(), 'THE STRIPS CAME BEFORE THE FIVE SECONDS').toBe('grid3x2');
  say('upright, nobody taps; waiting out the five seconds');
  await d.page.waitForTimeout(4200);
  expect(await noticeUp(d), 'THE NOTICE STAYED after five seconds').toBe(false);
  expect(await d.viewMode(), 'NO STRIPS after five seconds upright').toBe('both');
  const c = await inSight(d, `#mainScroll .frame-card[data-mfid="${fid}"]`);
  say(`   the two strips; shot 10 at ${c.top} px of ${c.vh}`);
  expect(c.ok, `SHOT 10 IS NOT ON SCREEN in the strips (top ${c.top} of ${c.vh})`).toBe(true);
  say('turning back: the strips stay');
  await d.page.setViewportSize(WIDE);
  await d.page.waitForTimeout(1800);
  expect(await d.viewMode(), 'TURNING BACK BROUGHT 3x2 BY ITSELF after the five seconds').toBe('both');
  await d.close();
});

// A PHONE, ONE STRIP, TURNED AGAIN AND AGAIN: THE SAME SHOT STAYS (10 December,
// Roman's iPhone: "when I turn the phone in the one-strip view it does not stay on
// the same frame"). His log: shot 23 in the middle, turned — "the turn keeps shot
// 24"; then 22, 23, 31, 33. The card noted as the middle one was renewed WHILE the
// phone was turning, from a page laid out anew at the old scroll position.
test('upright and back on a phone: six turns in the one-strip view, still the same shot', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'phone', token, false, { phone: { width: 390, height: 844 } });
  await d.newProjectOfKind('PHONE TURNS', 'landscape', 15);
  await d.settle();
  if (await d.page.locator('#projectListModal').isVisible()) {
    await d.page.locator('#projectListClose').click(); await d.page.waitForTimeout(300);
  }
  const fid = await d.page.evaluate(() => {
    const all = (Array.from(document.querySelectorAll('#mainScroll .frame-card[data-mfid]')) as HTMLElement[]).filter((e) => !!e.offsetParent);
    all[7].scrollIntoView({ block: 'center' });
    return all[7].dataset.mfid!;
  });
  await d.page.waitForTimeout(900);
  const middle = () => d.page.evaluate(() => {
    let best = '', dist = Infinity;
    for (const c of Array.from(document.querySelectorAll('#mainScroll .frame-card[data-mfid]')) as HTMLElement[]) {
      if (!c.offsetParent) continue;
      const r = c.getBoundingClientRect(); const dd = Math.abs(r.top + r.height / 2 - window.innerHeight / 2);
      if (dd < dist) { dist = dd; best = c.dataset.mfid!; }
    }
    return best;
  });
  expect(await middle(), 'shot 8 is the middle card before any turn').toBe(fid);
  for (let i = 1; i <= 6; i++) {
    await d.page.setViewportSize(i % 2 ? { width: 844, height: 390 } : { width: 390, height: 844 });
    await d.page.waitForTimeout(1900);
    const now = await middle();
    say(`   turn ${i} (${i % 2 ? 'sideways' : 'upright'}): the middle card is ${now === fid ? 'still shot 8' : `ANOTHER ONE (${now})`}`);
    expect(now, `AFTER TURN ${i} ANOTHER SHOT IS IN THE MIDDLE`).toBe(fid);
  }
  await d.close();
});
