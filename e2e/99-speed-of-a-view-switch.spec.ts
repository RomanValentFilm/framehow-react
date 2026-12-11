// THE SPEED OF A VIEW SWITCH — A MEASUREMENT, NOT A RULE (11 December, Roman's
// iPhone: "when I'm in NEEDS and click NOTES it takes ages till it appears";
// his log: our code 110–280 ms, then 0.9–2.8 s + 0.5–1.6 s until the screen
// shows it, in a project of 135 shots with pictures and no notes).
//
// Every tap on NEEDS / NOTES / a strip rebuilds the whole page. This measures
// what that costs as the project grows, on a phone held sideways (693×320, his
// screen), in the one-strip view he was in:
//
//   A  135 shots, no pictures
//   B  135 shots, a picture on each
//   C  B + 3 more versions on each shot (405 versions) + a note on each shot
//   D  300 shots with pictures + 3 versions each + a note each
//
// The numbers are the app's own log line ("redraw parts … then until the
// screen shows it: X + Y"). On the Mac they are smaller than on the iPhone;
// what counts is how they GROW from A to D — and the same test, run again
// after the fix, shows what the fix gave.
//
// Skipped in the full run (it measures, it does not judge). Run on its own:
//
//     FH_SPEED=1 npm run t -- -g "speed of a view switch"
//
// About 5 minutes (A–C). D, the 300 shots, only with FH_SPEED_BIG=1 (+~8 minutes).

import { test } from '@playwright/test';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 1_800_000 });

type Hooks = {
  __fh_test: {
    importPicturesProject(n: string, c: number): Promise<string | null>;
    pressNewVersion(i: number, s: string): void;
    showNotes(): void;
    typeNote(i: number, t: string): void;
  };
};

/** Tap a view-bar button and read the app's own line about that redraw. */
async function tapAndMeasure(d: Device, buttonId: string): Promise<{ code: number; screen: number; total: number; line: string } | null> {
  const before = new Set((await d.log()).filter((l) => l.includes('redraw parts')));
  const t0 = Date.now();
  await d.page.evaluate((id) => (document.getElementById(id) as HTMLElement).click(), buttonId);
  for (;;) {
    const fresh = (await d.log()).filter((l) => l.includes('redraw parts') && !before.has(l));
    if (fresh.length) {
      const line = fresh[0];
      // "redraw parts (ms, view ver): before the cards 3 · main cards built 44 · … · page put back, badges 0 · then until the screen shows it: 2869 + 871"
      const parts = line.slice(line.indexOf('):') + 2, line.indexOf('· then until')).split('·');
      const code = parts.reduce((sum, p) => sum + Number((p.trim().match(/(\d+)$/) ?? ['', '0'])[1]), 0);
      const m = line.match(/shows it: (\d+) \+ (\d+)/);
      const screen = m ? Number(m[1]) + Number(m[2]) : 0;
      return { code, screen, total: code + screen, line };
    }
    if (Date.now() - t0 > 30_000) return null;
    await d.page.waitForTimeout(100);
  }
}

async function measure(d: Device, label: string, results: string[]): Promise<void> {
  await d.page.waitForTimeout(2500);                    // let pictures and saves settle
  const rows: string[] = [];
  const totals: number[] = [];
  for (const [btn, what] of [
    ['notesStripBtn', 'NOTES on'], ['notesStripBtn', 'NOTES off'],
    ['needsStripBtn', 'NEEDS on'], ['needsStripBtn', 'NEEDS off'],
    ['notesStripBtn', 'NOTES on'], ['notesStripBtn', 'NOTES off'],
  ] as const) {
    const r = await tapAndMeasure(d, btn);
    if (!r) { rows.push(`${what}: no redraw line within 30 s`); continue; }
    rows.push(`${what}: our code ${r.code} ms · until on screen ${r.screen} ms · TOTAL ${r.total} ms`);
    totals.push(r.total);
    await d.page.waitForTimeout(1500);
  }
  const avg = totals.length ? Math.round(totals.reduce((a, b) => a + b, 0) / totals.length) : -1;
  const max = totals.length ? Math.max(...totals) : -1;
  say(`SPEED | ${label}`);
  rows.forEach((r) => say(`SPEED |    ${r}`));
  say(`SPEED |    average ${avg} ms · slowest ${max} ms`);
  results.push(`${label}: average ${avg} ms, slowest ${max} ms`);
}

async function addVersionsAndNotes(d: Device, shots: number): Promise<void> {
  say(`adding 3 versions to each of ${shots} shots`);
  for (let i = 0; i < shots; i++) {
    for (let k = 0; k < 3; k++) {
      await d.page.evaluate((ix) => (window as never as Hooks).__fh_test.pressNewVersion(ix, 'ver'), i);
    }
    if (i % 25 === 24) await d.page.waitForTimeout(300);
  }
  say(`a note on each of ${shots} shots`);
  await d.page.evaluate(() => (window as never as Hooks).__fh_test.showNotes());
  await d.page.waitForTimeout(1500);
  for (let i = 0; i < shots; i++) {
    await d.page.evaluate((ix) => (window as never as Hooks).__fh_test.typeNote(ix, `Note for shot ${ix + 1}: wardrobe, light, props.`), i);
  }
  await d.page.evaluate(() => document.getElementById('notesStripBtn')!.click());   // notes off again: every measure starts the same
  await d.page.waitForTimeout(1500);
}

test('speed of a view switch: NOTES / NEEDS on a phone, 135 and 300 shots', async ({ browser }) => {
  test.skip(!process.env.FH_SPEED, 'a measurement — run with FH_SPEED=1');
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'phone', token, false, { phone: { width: 693, height: 320 } });
  const results: string[] = [];
  const closeList = async () => {
    if (await d.page.locator('#projectListModal').isVisible().catch(() => false)) {
      await d.page.locator('#projectListClose').click(); await d.page.waitForTimeout(300);
    }
  };

  say('A — 135 shots, no pictures');
  await d.newProject('Speed A', 135);
  await d.settle(); await closeList();
  await d.setView('ver');
  await measure(d, 'A  135 shots, no pictures', results);

  say('B — 135 shots, a picture on each');
  await d.page.evaluate(() => (window as never as Hooks).__fh_test.importPicturesProject('Speed B', 135));
  await d.settle(); await closeList();
  await d.setView('ver');
  await measure(d, 'B  135 shots, a picture on each', results);

  say('C — B + 3 versions and a note on each shot');
  await addVersionsAndNotes(d, 135);
  await measure(d, 'C  135 shots, pictures, 405 versions, 135 notes', results);

  if (!process.env.FH_SPEED_BIG) {                       // D only with FH_SPEED_BIG=1 (it adds ~8 minutes)
    say('SPEED | ===== SUMMARY (on the Mac — the iPhone is several times slower; compare A→C) =====');
    results.forEach((r) => say(`SPEED | ${r}`));
    await d.close();
    return;
  }
  say('D — 300 shots with pictures, 3 versions and a note each');
  await d.page.evaluate(() => (window as never as Hooks).__fh_test.importPicturesProject('Speed D', 300));
  await d.settle(); await closeList();
  await d.setView('ver');
  await addVersionsAndNotes(d, 300);
  await measure(d, 'D  300 shots, pictures, 900 versions, 300 notes', results);

  say('SPEED | ===== SUMMARY (on the Mac — the iPhone is several times slower; compare A→D) =====');
  results.forEach((r) => say(`SPEED | ${r}`));
  await d.close();
});
