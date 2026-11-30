import * as fs from 'fs';
// TWO DEVICES, REAL BROWSERS, REAL SERVER (#309).
//
// The benches prove the rules in one second, and they will always be the first
// line of defence. But their "device" is a hand-written imitation of the app, so
// they cannot see a crash in the app's own code — and one such crash (#306) sat
// there for two days killing every pull on every reload, silently, while I asked
// Roman to test by hand.
//
// This runs the ACTUAL app in two browsers against the ACTUAL worker and a local
// database. A test here is the same thing as picking up the iPad, except it takes
// ninety seconds and nobody has to toggle airplane mode by hand.
//
// The pieces:
//   - the app served by vite, pointed at a local worker (VITE_API_BASE_URL)
//   - the worker run by `wrangler dev` with a local D1, so nothing touches
//     anything real
//   - two browser contexts = two devices, each with its own storage, its own
//     service worker, and its own offline switch
//   - the on-screen sync log read straight out of the page, so a test can assert
//     on what the app SAID it did, not only on what ended up on screen

import { type BrowserContext, type Page, type Browser, expect } from '@playwright/test';

/**
 * SAY WHAT IS HAPPENING (#309).
 *
 * These tests wait on real clocks — a three-second connection watch, a
 * five-second heartbeat, a two-second local save — so a minute can pass with
 * nothing on screen, and there is no way to tell "working" from "hung". Every
 * step announces itself, with the time it took.
 */
const started = Date.now();
export function say(what: string): void {
  const secs = ((Date.now() - started) / 1000).toFixed(1).padStart(5);
  console.log(`  ${secs}s  ${what}`);
}

/**
 * WHAT DIFFERS, SIDE BY SIDE (22 Sept).
 *
 * Two whole projects as the devices hold them. Everything that is not the same
 * is named: the shot it belongs to, the strip, and the versions of each side
 * written out as a person would read them — "TAKE 1(picture)[origin]". Shots
 * that agree are not mentioned. Nothing here judges; it only says.
 */
type WholeVersion = { label: string; stars: number; hidden: boolean; picture: boolean; strokes: number; note: string; tag: string | null };
type WholeShot = { name: string; versions: Record<string, WholeVersion[]> } & Record<string, unknown>;
type WholeText = { shots: WholeShot[] } & Record<string, unknown>;

export function sideBySide(nameA: string, textA: string, nameB: string, textB: string): string {
  let A: WholeText, B: WholeText;
  try { A = JSON.parse(textA) as WholeText; B = JSON.parse(textB) as WholeText; }
  catch { return 'what differs: the two projects could not be read as words'; }

  const same = (p: unknown, q: unknown): boolean => JSON.stringify(p) === JSON.stringify(q);
  const reads = (v: WholeVersion): string =>
    `${v.label}${v.picture ? '(picture)' : ''}${v.strokes ? `(${v.strokes} strokes)` : ''}`
    + `${v.stars ? `(${v.stars} stars)` : ''}${v.hidden ? '(hidden)' : ''}${v.tag ? `[${v.tag}]` : ''}`;
  const list = (vs: WholeVersion[] | undefined): string => (vs?.length ? vs.map(reads).join(' · ') : '(none)');

  const out: string[] = [];
  const shotsA = A.shots ?? [], shotsB = B.shots ?? [];
  if (shotsA.length !== shotsB.length) out.push(`  shot count — ${nameA}: ${shotsA.length} | ${nameB}: ${shotsB.length}`);
  for (let s = 0; s < Math.max(shotsA.length, shotsB.length); s++) {
    const sa = shotsA[s], sb = shotsB[s];
    if (same(sa, sb)) continue;
    out.push(`  SHOT ${s + 1} — ${nameA}: "${sa?.name ?? '(not there)'}" | ${nameB}: "${sb?.name ?? '(not there)'}"`);
    const strips = new Set([...Object.keys(sa?.versions ?? {}), ...Object.keys(sb?.versions ?? {})]);
    for (const strip of strips) {
      const va = sa?.versions?.[strip], vb = sb?.versions?.[strip];
      if (same(va, vb)) continue;
      out.push(`    ${strip} · ${nameA}: ${list(va)}`);
      out.push(`    ${strip} · ${nameB}: ${list(vb)}`);
    }
    for (const field of new Set([...Object.keys(sa ?? {}), ...Object.keys(sb ?? {})])) {
      if (field === 'versions') continue;
      const fa = (sa as Record<string, unknown> | undefined)?.[field];
      const fb = (sb as Record<string, unknown> | undefined)?.[field];
      if (same(fa, fb)) continue;
      out.push(`    ${field} · ${nameA}: ${JSON.stringify(fa)} | ${nameB}: ${JSON.stringify(fb)}`);
    }
  }
  // Everything outside the shots — strips, setups, categories, groups, orders.
  for (const field of new Set([...Object.keys(A), ...Object.keys(B)])) {
    if (field === 'shots') continue;
    if (same(A[field], B[field])) continue;
    out.push(`  ${field} · ${nameA}: ${JSON.stringify(A[field])}`);
    out.push(`  ${field} · ${nameB}: ${JSON.stringify(B[field])}`);
  }
  return out.length ? `what differs, side by side:\n${out.join('\n')}` : 'what differs: nothing named — the two texts differ only in their spacing';
}

export const API = process.env.FH_API ?? 'http://127.0.0.1:8787';
export const APP = process.env.FH_APP ?? 'http://127.0.0.1:5173';

/** A fresh account, so tests never collide with each other or with real data. */
export async function freshAccount(): Promise<{ email: string; password: string; token: string }> {
  const email = `bench-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  const password = 'bench-password-1234';
  const res = await fetch(`${API}/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Bench', email, password, profession: 'director' }),
  });
  if (!res.ok) throw new Error(`signup failed: ${res.status} ${await res.text()}`);
  // The token lives at session.token — reading it from the wrong place put
  // "undefined" in every device's storage and cost a three-minute run to find
  // out. So it is checked here, against the server, before anything else starts.
  const body = await res.json() as { session?: { token?: string } };
  const token = body.session?.token;
  if (!token) throw new Error(`signup gave no session token. Answer was: ${JSON.stringify(body)}`);

  const who = await fetch(`${API}/user/me`, { headers: { Authorization: `Bearer ${token}` } });
  if (!who.ok) {
    throw new Error(`the fresh token does not work: /user/me said ${who.status}. `
      + `Nothing else can pass until that does.`);
  }
  return { email, password, token };
}

/**
 * One device: a browser context of its own, signed in, with the app open and the
 * test door available.
 *
 * The session token is put in localStorage before the app loads, which is the
 * app's own restore path — the same one a returning user takes. Nothing is
 * clicked to sign in, because signing in is not what these tests are about.
 */
export class Device {
  readonly name: string;
  readonly ctx: BrowserContext;
  readonly page: Page;

  private constructor(name: string, ctx: BrowserContext, page: Page) {
    this.name = name; this.ctx = ctx; this.page = page;
  }

  /**
   * @param asTablet the app decides whether it is a Desktop, a Tablet or a Phone
   *   from the user agent and the touch points — so a device that should report
   *   itself as "Tablet" has to actually look like an iPad. That name travels in
   *   every push and shows up in the log, which is how we tell the two apart.
   */
  static async open(browser: Browser, name: string, token: string,
                    asTablet = false,
                    /** A SMALL STORAGE LIMIT for this device's requests (#533): the
                     *  simulator's local worker honours the header, the live one
                     *  ignores it. So a test can fill an account in seconds. */
                    /** EXTRA IN THE ADDRESS (9 Oct): what a person's browser
                     *  carries when they open a link out of a mail, e.g.
                     *  `&reset=<token>`. */
                    opts: { storageLimitMb?: number; openWith?: string;
                      /** A TOUCH iPHONE from the start (29 Oct): the app decides "phone"
                       *  and "touch" once at startup, so the size and touch must be
                       *  there before the first load — resizing a desktop later is not it. */
                      phone?: { width: number; height: number } } = {}): Promise<Device> {
    const extra = opts.storageLimitMb
      ? { extraHTTPHeaders: { 'X-FH-Storage-Limit-MB': String(opts.storageLimitMb) } }
      : {};
    const ctx = await browser.newContext(opts.phone
      ? {
        viewport: opts.phone,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15'
          + ' (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        hasTouch: true,
        isMobile: false,
        deviceScaleFactor: 3,
        ...extra,
      }
      : asTablet
      ? {
        viewport: { width: 1180, height: 820 },
        userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15'
          + ' (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        hasTouch: true,
        isMobile: false,
        deviceScaleFactor: 2,
        ...extra,
      }
      : { viewport: { width: 1440, height: 900 }, ...extra });
    const page = await ctx.newPage();
    // The app reads these at startup. Seeded before the first load so the app
    // comes up signed in, exactly as it does for a returning user.
    await page.addInitScript((tok) => {
      localStorage.setItem('fh_session_token', tok as string);
      localStorage.setItem('fh_test', '1');
      localStorage.setItem('fh_sync_log', '1');   // the log strip, so we can read it
      localStorage.setItem('fh_debug', '1');
      // ARE THIS PAGE'S TIMERS RUNNING? (run 172). A device went silent for a
      // minute — not even a timer-driven log line — so the question is whether
      // the browser has put the window to sleep. One tick a second, readable
      // from the test.
      const w = window as unknown as { __ticks: number };
      w.__ticks = 0;
      setInterval(() => { w.__ticks++; }, 1000);
    }, token);
    page.on('console', (m) => {
      if (m.type() === 'error') console.log(`  [${name} console] ${m.text()}`);
    });
    page.on('pageerror', (e) => console.log(`  [${name} PAGE ERROR] ${e.message}`));
    say(`opening ${name}…`);
    await page.goto(`${APP}/app/?fhtest=1&fhsync=1${opts.openWith ?? ''}`);
    await page.waitForFunction(() => Boolean((window as never as { __fh_test?: unknown }).__fh_test)
        && Boolean((window as never as { __fh_booted?: boolean }).__fh_booted),
      undefined, { timeout: 30_000 });
    say(`${name} is open and signed in`);
    return new Device(name, ctx, page);
  }

  /**
   * Wait until the app has written its local save.
   *
   * The save waits two seconds after your last action, and a reload before it
   * lands finds nothing on the device — which is real, but it is not what these
   * tests are about. A person takes longer than two seconds to reach for the
   * refresh button.
   */
  /**
   * WAIT UNTIL THIS DEVICE HAS NOTHING LEFT TO DO (#496, runs 155–161).
   *
   * This used to look for a "saving:" line anywhere in the log. The app writes
   * that line only when the number of frames it remembers as on the server
   * CHANGES, and the log keeps 300 lines — so in any long test the one such
   * line scrolled away and every later settle waited twenty seconds for
   * nothing. The tests that passed were the short ones.
   *
   * Settled means: the local save has had its two seconds, and the log has
   * been quiet for a moment — no push, no fetch, no redraw still going on.
   */
  async settle(): Promise<void> {
    const started = Date.now();
    let lastCount = (await this.log()).length;
    let quietSince = Date.now();
    for (;;) {
      await this.page.waitForTimeout(300);
      const n = (await this.log()).length;
      if (n !== lastCount) { lastCount = n; quietSince = Date.now(); }
      const quiet = Date.now() - quietSince;
      if (Date.now() - started >= 2_300 && quiet >= 1_000) return;
      if (Date.now() - started > 25_000) { say(`${this.name}: still busy after 25s — carrying on`); return; }
    }
  }

  /** Reload, as pressing refresh does. The app restores from its own local save. */
  async reload(): Promise<void> {
    say(`${this.name}: reloading`);
    await this.page.reload();
    // Up means BOOTED — the project restored (or the list shown) — not merely
    // the door on the page (#523, run 289: test 03 typed before the frames were back).
    await this.page.waitForFunction(
      () => Boolean((window as never as { __fh_test?: unknown; __fh_booted?: boolean }).__fh_test)
        && Boolean((window as never as { __fh_booted?: boolean }).__fh_booted),
      undefined, { timeout: 30_000 });
    say(`${this.name}: back up after the reload`);
  }

  /** Airplane mode. Playwright cuts the network for this context only, so one
   *  device can be offline while the other is not. */
  async offline(yes: boolean): Promise<void> {
    say(`${this.name}: ${yes ? 'going offline (airplane mode on)' : 'coming back online'}`);
    await this.ctx.setOffline(yes);
  }

  // --- the test door -------------------------------------------------------

  async newProject(name: string, frames: number): Promise<string | null> {
    say(`${this.name}: making "${name}" with ${frames} frames, and saving it`);
    const id = await this.newProjectInner(name, frames);
    // A SAVE THAT GIVES NO CLOUD ID MUST SAY WHY (22 Sept, run 340). In the
    // full run "project is on the server (null)" was followed by a failure two
    // steps later, and by then nothing was left to read. The app writes the
    // reason to its own log at that moment; it is printed here, where it is
    // still true.
    if (!id) {
      const tail = (await this.log()).slice(0, 30).map((l) => '    ' + l).join('\n');
      throw new Error(`${this.name}: SAVING "${name}" GAVE NO CLOUD ID — the project stayed on the device.\n`
        + `Its own log, newest first:\n${tail}`);
    }
    say(`${this.name}: project is on the server (${String(id).slice(0, 8)})`);
    return id;
  }

  private newProjectInner(name: string, frames: number): Promise<string | null> {
    return this.page.evaluate(([n, c]) =>
      (window as never as { __fh_test: { newProject(n: string, c: number): Promise<string | null> } })
        .__fh_test.newProject(n as string, c as number), [name, frames]);
  }

  /** The second device opens the project the first one made. */
  /**
   * HOLD ONE REQUEST OPEN (#425).
   *
   * The race we need is "an answer arrives after you opened another project".
   * Against a local server every answer arrives in a millisecond, so the race
   * never happens and a test written around it passes whether the fault is
   * there or not — which is exactly what the first version of this test did.
   *
   * So the answer is held open deliberately: the request goes out for real, and
   * is let through after the switch has happened.
   */
  async holdAnswerFor(projectId: string, ms: number): Promise<void> {
    await this.page.route(`**/projects/${projectId}/sync*`, async (route) => {
      await new Promise((r) => setTimeout(r, ms));
      await route.continue();
    });
  }

  /** Stop holding anything back. */
  async holdNothing(): Promise<void> {
    await this.page.unroute('**/projects/*/sync*');
  }

  /** Start a fetch and do not wait for it (#425). */
  async startPullWithoutWaiting(): Promise<void> {
    await this.page.evaluate(() =>
      (window as never as { __fh_test: { startPullWithoutWaiting(): void } })
        .__fh_test.startPullWithoutWaiting());
  }

  /** Build a project and stop — no save, no server. What a person has on a
   *  plane after pressing NEW PROJECT. */
  async buildProjectWithoutSaving(name: string, frames: number): Promise<void> {
    say(`${this.name}: building "${name}" with ${frames} frames, with no signal`);
    await this.page.evaluate(([n, c]) =>
      (window as never as { __fh_test: { buildProjectWithoutSaving(n: string, c: number): Promise<void> } })
        .__fh_test.buildProjectWithoutSaving(n as string, c as number),
      [name, frames] as [string, number]);
  }

  /** The device copies the project list would show (12 Oct). */
  deviceCopies(): Promise<Array<{ name: string | null; projectId: string | null; parked: boolean }>> {
    return this.page.evaluate(() =>
      (window as never as { __fh_test: { deviceCopies(): Promise<Array<{ name: string | null; projectId: string | null; parked: boolean }>> } })
        .__fh_test.deviceCopies());
  }

  /** Save the open project, making it on the server if it is not there yet. */
  saveThisProject(): Promise<void> {
    return this.page.evaluate(() =>
      (window as never as { __fh_test: { saveThisProject(): Promise<void> } })
        .__fh_test.saveThisProject());
  }

  /** SAVE AS NEW on what is on screen (#523). */
  saveAsNewProject(name: string): Promise<void> {
    say(`${this.name}: saving what is on screen as a NEW project "${name}"`);
    return this.page.evaluate((n) =>
      (window as never as { __fh_test: { saveAsNewProject(n: string): Promise<void> } })
        .__fh_test.saveAsNewProject(n as string), name);
  }

  // --- BIG DAY (#509) --------------------------------------------------------

  async newProjectOfKind(name: string, kind: 'landscape' | 'portrait' | 'fitting', frames: number): Promise<string | null> {
    say(`${this.name}: making the ${kind} project "${name}" with ${frames} shots`);
    return this.page.evaluate(([n, k, c]) =>
      (window as never as { __fh_test: { newProjectOfKind(n: string, k: string, c: number): Promise<string | null> } })
        .__fh_test.newProjectOfKind(n as string, k as string, c as number), [name, kind, frames] as [string, string, number]);
  }

  /** Import one of Roman's PDFs from e2e/fixtures (they stay on his Mac). */
  async importPdfProject(name: string, fileName: string): Promise<string | null> {
    const path = `${process.cwd()}/e2e/fixtures/${fileName}`;
    if (!fs.existsSync(path)) { say(`${this.name}: no ${fileName} in e2e/fixtures — skipping`); return null; }
    const base64 = fs.readFileSync(path).toString('base64');
    say(`${this.name}: importing ${fileName} (${Math.round(base64.length * 0.75 / 1024)} KB) as "${name}"`);
    return this.page.evaluate(([n, b]) =>
      (window as never as { __fh_test: { importPdfProject(n: string, b: string): Promise<string | null> } })
        .__fh_test.importPdfProject(n as string, b as string), [name, base64] as [string, string]);
  }

  /** Every PDF in e2e/fixtures, alphabetical. */
  static fixturePdfs(): string[] {
    const dir = `${process.cwd()}/e2e/fixtures`;
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.pdf')).sort();
  }

  async importPicturesProject(name: string, count: number): Promise<string | null> {
    say(`${this.name}: importing ${count} pictures as "${name}"`);
    return this.page.evaluate(([n, c]) =>
      (window as never as { __fh_test: { importPicturesProject(n: string, c: number): Promise<string | null> } })
        .__fh_test.importPicturesProject(n as string, c as number), [name, count] as [string, number]);
  }

  /** The whole project, flat, as JSON text — for holding two devices against
   *  each other. Private numbers are not in it. */
  async whole(): Promise<string> {
    const w = await this.page.evaluate(() => (window as never as { __fh_test: { whole(): unknown } }).__fh_test.whole());
    return JSON.stringify(w, null, 1);
  }

  /** Wait until two devices hold the SAME whole project. On failure, say the
   *  first line that differs, with both sides, so the fault is readable. */
  static async waitUntilWholeAgrees(a: Device, b: Device, why: string, timeoutMs = 90_000): Promise<string> {
    say(`waiting for ${a.name} and ${b.name} to hold the same whole project…`);
    const deadline = Date.now() + timeoutMs;
    let x = '', y = '';
    for (;;) {
      await Device.nudgeOneAtATime(a, b);
      [x, y] = [await a.whole(), await b.whole()];
      if (x === y) { say(`whole project agrees (${x.length} chars)`); return x; }
      if (Date.now() > deadline) break;
      await a.page.waitForTimeout(700);
    }
    const xl = x.split('\n'), yl = y.split('\n');
    let i = 0; while (i < xl.length && i < yl.length && xl[i] === yl[i]) i++;
    // Both logs, so the fault is readable without a re-run.
    for (const d of [a, b]) {
      const all = await d.log().catch(() => [] as string[]);
      const lines = all.slice(0, 60);
      say(`${d.name} log (newest first):\n${lines.map((l) => '    ' + l.slice(0, 220)).join('\n')}`);
      const tagLines = all.filter((l) => /tag[: ]/.test(l)).slice(0, 25);
      if (tagLines.length) say(`${d.name} tag lines:\n${tagLines.map((l) => '    ' + l.slice(0, 220)).join('\n')}`);
    }
    // WHICH SHOT, AND WHICH VERSION (22 Sept, run 342). The first differing
    // line names neither — it reads "}" against "}," — and these two tests do
    // not fail the same way twice, so there may be no second chance to look.
    // Everything that differs is said here, in the app's own words, side by
    // side, at the moment it is still true.
    say(sideBySide(a.name, x, b.name, y));
    throw new Error(`${why}\n  first difference at line ${i + 1}:\n  ${a.name}: ${(xl[i] ?? '(end)').trim()}\n  ${b.name}: ${(yl[i] ?? '(end)').trim()}`
      + `\n  around:\n${xl.slice(Math.max(0, i - 3), i + 3).map((l) => '    ' + l).join('\n')}`);
  }

  /** The projects the server lists for this account — names, alphabetical. */
  static async projectNames(token: string): Promise<string[]> {
    const res = await fetch(`${API}/projects`, { headers: { Authorization: `Bearer ${token}` } });
    const body = await res.json() as { projects: Array<{ name: string; deleted_at: number | null }> };
    return body.projects.filter((p) => !p.deleted_at).map((p) => p.name).sort();
  }

  async openProject(id: string): Promise<void> {
    say(`${this.name}: opening the project from the server`);
    // A WATCHDOG (#510, run 216): an open that never returns — a push loop —
    // used to run the test into its ten-minute limit with no log to read.
    const opened = this.page.evaluate((pid) =>
      (window as never as { __fh_test: { openProject(id: string): Promise<void> } })
        .__fh_test.openProject(pid as string), id);
    const timeout = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 60_000));
    const result = await Promise.race([opened.then(() => 'ok' as const), timeout]);
    if (result === 'timeout') {
      throw new Error(`${this.name}: OPENING THE PROJECT NEVER FINISHED (60s).\n`
        + `${this.name} log (newest first):\n${(await this.log()).slice(0, 60).map((l) => '  ' + l).join('\n')}`);
    }
    say(`${this.name}: project open`);
  }

  /**
   * WRITING IS TOUCHING (23 Sept, run 344).
   *
   * This door called the app's write straight out, with no tap and no key —
   * so the app, which counts a device as awake only while a finger, a key or
   * a scroll reaches it, never counted the writer as awake at all. In run 344
   * the tablet wrote, then said "nobody has touched this device for a while"
   * and stopped asking the server, and the desktop's writing — already up
   * there for half a minute — had no way in. Nobody can write on a device
   * without touching it, so the door does what a person does first.
   */
  async writeUnder(index: number, text: string): Promise<void> {
    await this.nudge();
    return this.page.evaluate(([i, t]) =>
      (window as never as { __fh_test: { writeUnder(i: number, t: string): void } })
        .__fh_test.writeUnder(i as number, t as string), [index, text]);
  }

  moveFrame(from: number, to: number): Promise<void> {
    return this.page.evaluate(([f, t]) =>
      (window as never as { __fh_test: { moveFrame(f: number, t: number): void } })
        .__fh_test.moveFrame(f as number, t as number), [from, to]);
  }

  renameCategory(index: number, name: string): Promise<void> {
    return this.page.evaluate(([i, n]) =>
      (window as never as { __fh_test: { renameCategory(i: number, n: string): void } })
        .__fh_test.renameCategory(i as number, n as string), [index, name]);
  }

  // --- the pen (#356) ------------------------------------------------------

  /** Draw one stroke on a version. Returns how many strokes it then holds. */
  draw(frameIndex: number, strip = 'ver', versionIndex = 0): Promise<number> {
    return this.page.evaluate(([i, s, v]) =>
      (window as never as { __fh_test: { drawOnVersion(i: number, s: string, v: number): Promise<number> } })
        .__fh_test.drawOnVersion(i as number, s as string, v as number),
      [frameIndex, strip, versionIndex] as [number, string, number]);
  }

  /** Open the big view on a version and leave it OPEN (13 Oct). */
  async openBigView(frameIndex: number, strip: string, versionIndex: number): Promise<void> {
    say(`${this.name}: opening the big view on shot ${frameIndex + 1} ${strip} version ${versionIndex + 1}, and leaving it open`);
    await this.page.evaluate(([i, s, v]) =>
      (window as never as { __fh_test: { openBigView(i: number, s: string, v: number): void } }).__fh_test.openBigView(i as number, s as string, v as number),
      [frameIndex, strip, versionIndex] as [number, string, number]);
    await this.page.waitForTimeout(400);
  }
  /** One stroke into the big view that is already open. */
  strokeInOpenBigView(frameIndex: number, strip: string, versionIndex: number): Promise<number> {
    return this.page.evaluate(([i, s, v]) =>
      (window as never as { __fh_test: { strokeInOpenBigView(i: number, s: string, v: number): number } })
        .__fh_test.strokeInOpenBigView(i as number, s as string, v as number),
      [frameIndex, strip, versionIndex] as [number, string, number]);
  }
  closeBigView(): Promise<void> {
    say(`${this.name}: closing the big view`);
    return this.page.evaluate(() =>
      (window as never as { __fh_test: { closeBigView(): Promise<void> } }).__fh_test.closeBigView());
  }

  /** How many strokes the project holds for that version. */
  strokes(frameIndex: number, strip = 'ver', versionIndex = 0): Promise<number> {
    return this.page.evaluate(([i, s, v]) =>
      (window as never as { __fh_test: { strokeCount(i: number, s: string, v: number): number } })
        .__fh_test.strokeCount(i as number, s as string, v as number),
      [frameIndex, strip, versionIndex] as [number, string, number]);
  }

  /** What the card is showing: 'main', or 'ver 2' and so on. */
  cardShowing(frameIndex: number): Promise<string> {
    return this.page.evaluate((i) =>
      (window as never as { __fh_test: { cardShowing(i: number): string } })
        .__fh_test.cardShowing(i as number), frameIndex);
  }

  /** Which view the app is in. */
  viewMode(): Promise<string> {
    return this.page.evaluate(() =>
      (window as never as { __fh_test: { viewMode(): string } }).__fh_test.viewMode());
  }

  /** Open a shooting order for editing, as tapping its name does. */
  async openOrder(orderIndex = 0): Promise<void> {
    say(`${this.name}: opening shooting order ${orderIndex + 1}`);
    await this.page.evaluate((i) =>
      (window as never as { __fh_test: { openOrder(i: number): void } })
        .__fh_test.openOrder(i as number), orderIndex);
  }

  /** Close the shooting order, as pressing done does. */
  async closeOrder(): Promise<void> {
    await this.page.evaluate(() =>
      (window as never as { __fh_test: { closeOrder(): void } }).__fh_test.closeOrder());
  }

  /** Which shooting order is open for editing, or null. */
  orderBeingEdited(): Promise<string | null> {
    return this.page.evaluate(() =>
      (window as never as { __fh_test: { orderBeingEdited(): string | null } })
        .__fh_test.orderBeingEdited());
  }

  /** Look at a strip, as showing it on screen does. */
  async lookAtStrip(frameIndex: number, strip: string): Promise<void> {
    await this.page.evaluate(([i, s]) =>
      (window as never as { __fh_test: { lookAtStrip(i: number, s: string): void } })
        .__fh_test.lookAtStrip(i as number, s as string),
      [frameIndex, strip] as [number, string]);
  }

  /** The version tabs on a frame, as they read on screen. */
  versionLabels(frameIndex: number, strip = 'ver'): Promise<string[]> {
    return this.page.evaluate(([i, s]) =>
      (window as never as { __fh_test: { versionLabels(i: number, s: string): string[] } })
        .__fh_test.versionLabels(i as number, s as string),
      [frameIndex, strip] as [number, string]);
  }

  /** Put a picture on a version, as loading one from the camera roll does. */
  async putPicture(frameIndex: number, dataUrl: string): Promise<void> {
    await this.page.evaluate(([i, d]) =>
      (window as never as { __fh_test: { putPicture(i: number, d: string): void } })
        .__fh_test.putPicture(i as number, d as string),
      [frameIndex, dataUrl] as [number, string]);
  }

  /** Is the card's canvas showing nothing at this instant? */
  cardIsBlank(frameIndex: number, strip = 'ver', versionIndex = 0): Promise<boolean> {
    return this.page.evaluate(([i, s, v]) =>
      (window as never as { __fh_test: { cardIsBlank(i: number, s: string, v: number): boolean } })
        .__fh_test.cardIsBlank(i as number, s as string, v as number),
      [frameIndex, strip, versionIndex] as [number, string, number]);
  }

  /** Turn the pencil on or off. */
  async setScribbleMode(on: boolean): Promise<void> {
    say(`${this.name}: pencil ${on ? 'on' : 'off'}`);
    await this.page.evaluate((o) =>
      (window as never as { __fh_test: { setScribbleMode(o: boolean): void } })
        .__fh_test.setScribbleMode(o as boolean), on);
  }

  /** One scribble stroke across a card. Returns how many that frame then holds. */
  scribble(frameIndex: number): Promise<number> {
    return this.page.evaluate((i) =>
      (window as never as { __fh_test: { scribbleOn(i: number): number } })
        .__fh_test.scribbleOn(i as number), frameIndex);
  }

  /** Put the pen down and leave it down. */
  async scribbleStart(frameIndex: number): Promise<void> {
    await this.page.evaluate((i) =>
      (window as never as { __fh_test: { scribbleStart(i: number): void } })
        .__fh_test.scribbleStart(i as number), frameIndex);
  }

  /** Lift the pen. Returns how many strokes the frame then holds. */
  scribbleEnd(frameIndex: number): Promise<number> {
    return this.page.evaluate((i) =>
      (window as never as { __fh_test: { scribbleEnd(i: number): number } })
        .__fh_test.scribbleEnd(i as number), frameIndex);
  }

  /** A quick small mark with a finger — a tick, a short dash. */
  async scribbleQuickTick(frameIndex: number): Promise<void> {
    await this.page.evaluate((i) =>
      (window as never as { __fh_test: { scribbleQuickTick(i: number): void } })
        .__fh_test.scribbleQuickTick(i as number), frameIndex);
  }

  /** How far the frame's last scribble stroke travels. A dot travels nowhere. */
  lastScribbleSpan(frameIndex: number): Promise<number> {
    return this.page.evaluate((i) =>
      (window as never as { __fh_test: { lastScribbleSpan(i: number): number } })
        .__fh_test.lastScribbleSpan(i as number), frameIndex);
  }

  /** How many scribble strokes a frame holds. */
  scribbleCount(frameIndex: number): Promise<number> {
    return this.page.evaluate((i) =>
      (window as never as { __fh_test: { scribbleCount(i: number): number } })
        .__fh_test.scribbleCount(i as number), frameIndex);
  }

  /** How far down the page is, right now. */
  scrollPosition(): Promise<number> {
    return this.page.evaluate(() =>
      (window as never as { __fh_test: { scrollPosition(): number } })
        .__fh_test.scrollPosition());
  }

  /** Which thing is doing the scrolling. */
  scrollerName(): Promise<string> {
    return this.page.evaluate(() =>
      (window as never as { __fh_test: { scrollerName(): string } })
        .__fh_test.scrollerName());
  }

  /** Scroll the page, as a finger does. */
  async scrollTo(y: number): Promise<void> {
    await this.page.evaluate((v) =>
      (window as never as { __fh_test: { scrollTo(v: number): void } })
        .__fh_test.scrollTo(v as number), y);
  }

  /** Swipe across a card's picture to show its version. */
  async swipeCard(frameIndex: number): Promise<void> {
    await this.page.evaluate((i) =>
      (window as never as { __fh_test: { swipeCard(i: number): void } })
        .__fh_test.swipeCard(i as number), frameIndex);
  }

  /** Put a setup on a frame, as tapping it in SETUPS mode does. */
  async putSetupOnFrame(frameIndex: number, setupId: string): Promise<void> {
    await this.page.evaluate(([i, id]) =>
      (window as never as { __fh_test: { putSetupOnFrame(i: number, id: string): void } })
        .__fh_test.putSetupOnFrame(i as number, id as string),
      [frameIndex, setupId] as [number, string]);
  }

  /** Leave SETUPS mode by its own button. */
  async leaveSetups(): Promise<void> {
    await this.page.evaluate(() =>
      (window as never as { __fh_test: { leaveSetups(): void } }).__fh_test.leaveSetups());
  }

  /** Tag a version with the frame's setup. */
  async tagVersion(frameIndex: number, strip = 'ver', versionIndex = 0): Promise<void> {
    await this.page.evaluate(([i, s, v]) =>
      (window as never as { __fh_test: { tagVersion(i: number, s: string, v: number): void } })
        .__fh_test.tagVersion(i as number, s as string, v as number),
      [frameIndex, strip, versionIndex] as [number, string, number]);
  }

  /** What the version's tag says: 'none', or the setup whose colour it wears. */
  versionTag(frameIndex: number, strip = 'ver', versionIndex = 0): Promise<string> {
    return this.page.evaluate(([i, s, v]) =>
      (window as never as { __fh_test: { versionTag(i: number, s: string, v: number): string } })
        .__fh_test.versionTag(i as number, s as string, v as number),
      [frameIndex, strip, versionIndex] as [number, string, number]);
  }

  /** Press a view button. */
  async setView(mode: string): Promise<void> {
    say(`${this.name}: switching to ${mode}`);
    await this.page.evaluate((m) =>
      (window as never as { __fh_test: { setView(m: string): void } })
        .__fh_test.setView(m as string), mode);
  }

  // --- shooting orders -----------------------------------------------------

  newSortOrder(name?: string): Promise<string> {
    return this.page.evaluate((n) =>
      (window as never as { __fh_test: { newSortOrder(n?: string): string } })
        .__fh_test.newSortOrder(n as string | undefined), name);
  }

  // --- groups, and the orders made inside them (#382) -----------------------

  async makeGroup(name: string, frameIndexes: number[]): Promise<number> {
    say(`${this.name}: making the group ${name}`);
    return this.page.evaluate(([n, ids]) =>
      (window as never as { __fh_test: { makeGroup(n: string, ids: number[]): number } })
        .__fh_test.makeGroup(n as string, ids as number[]),
      [name, frameIndexes] as [string, number[]]);
  }

  /** Move a card up or down INSIDE the open group — the story flow of a group. */
  moveInGroup(frameIndex: number, direction: 'up' | 'down'): Promise<boolean> {
    return this.page.evaluate(([i, d]) =>
      (window as never as { __fh_test: { moveInGroup(i: number, d: 'up' | 'down'): boolean } })
        .__fh_test.moveInGroup(i as number, d as 'up' | 'down'),
      [frameIndex, direction] as [number, 'up' | 'down']);
  }

  /** One group written out flat: its name and its shots in order. The simplest
   *  thing to hold two devices against, same as orderAsText. */
  async groupAsText(groupId: number): Promise<string> {
    const g = (await this.read()).groups.find((x) => x.id === groupId);
    if (!g) return '(no group)';
    return `${g.name}: ${g.frames.join(' ')}`;
  }

  async enterGroup(groupId: number | null): Promise<void> {
    say(`${this.name}: going into ${groupId === null ? 'ALL' : `group ${groupId}`}`);
    await this.page.evaluate((g) =>
      (window as never as { __fh_test: { enterGroup(g: number | null): void } })
        .__fh_test.enterGroup(g as number | null), groupId);
  }

  whichGroup(): Promise<number | null> {
    return this.page.evaluate(() =>
      (window as never as { __fh_test: { whichGroup(): number | null } })
        .__fh_test.whichGroup());
  }

  /** The group name as it reads in the view bar, or null if it is not there. */
  groupLabelOnScreen(): Promise<string | null> {
    return this.page.evaluate(() =>
      (window as never as { __fh_test: { groupLabelOnScreen(): string | null } })
        .__fh_test.groupLabelOnScreen());
  }

  /** Choose an order from the SORT BY menu, as clicking its line does. */
  async pickOrder(orderIndex: number): Promise<void> {
    say(`${this.name}: choosing order ${orderIndex + 1} from the SORT BY menu`);
    await this.page.evaluate((i) =>
      (window as never as { __fh_test: { pickOrder(i: number): void } })
        .__fh_test.pickOrder(i as number), orderIndex);
  }

  // --- renames in NEEDS (#388) ---------------------------------------------

  async renameNeedTable(tableId: string, name: string): Promise<void> {
    say(`${this.name}: renaming the column ${tableId} to ${name}`);
    await this.page.evaluate(([t, n]) =>
      (window as never as { __fh_test: { renameNeedTable(t: string, n: string): void } })
        .__fh_test.renameNeedTable(t as string, n as string),
      [tableId, name] as [string, string]);
  }

  async renameNeedItem(tableId: string, itemId: string, name: string): Promise<void> {
    say(`${this.name}: renaming ${itemId} to ${name}`);
    await this.page.evaluate(([t, i, n]) =>
      (window as never as { __fh_test: { renameNeedItem(t: string, i: string, n: string): void } })
        .__fh_test.renameNeedItem(t as string, i as string, n as string),
      [tableId, itemId, name] as [string, string, string]);
  }

  needTables(categoryIndex = 0): Promise<string[]> {
    return this.page.evaluate((i) =>
      (window as never as { __fh_test: { needTables(i: number): string[] } })
        .__fh_test.needTables(i as number), categoryIndex);
  }

  async renameStrip(strip: string, label: string): Promise<void> {
    say(`${this.name}: renaming the ${strip} strip to ${label}`);
    await this.page.evaluate(([st, l]) =>
      (window as never as { __fh_test: { renameStrip(st: string, l: string): void } })
        .__fh_test.renameStrip(st as string, l as string),
      [strip, label] as [string, string]);
  }

  stripName(strip: string): Promise<string> {
    return this.page.evaluate((st) =>
      (window as never as { __fh_test: { stripName(st: string): string } })
        .__fh_test.stripName(st as string), strip);
  }

  /** Press NEW on a frame, as the button does (#392). */
  async newFrameAfter(frameIndex: number): Promise<number> {
    say(`${this.name}: pressing NEW after frame ${frameIndex + 1}`);
    return this.page.evaluate((i) =>
      (window as never as { __fh_test: { newFrameAfter(i: number): number } })
        .__fh_test.newFrameAfter(i as number), frameIndex);
  }

  async renameFrame(frameIndex: number, label: string): Promise<void> {
    say(`${this.name}: renaming frame ${frameIndex + 1} to ${label}`);
    await this.page.evaluate(([i, l]) =>
      (window as never as { __fh_test: { renameFrame(i: number, l: string): void } })
        .__fh_test.renameFrame(i as number, l as string),
      [frameIndex, label] as [number, string]);
  }

  frameLabelById(id: number): Promise<string | null> {
    return this.page.evaluate((i) =>
      (window as never as { __fh_test: { frameLabelById(i: number): string | null } })
        .__fh_test.frameLabelById(i as number), id);
  }

  async renameFrameById(id: number, label: string): Promise<void> {
    say(`${this.name}: renaming frame ${id} to ${label}`);
    await this.page.evaluate(([i, l]) =>
      (window as never as { __fh_test: { renameFrameById(i: number, l: string): void } })
        .__fh_test.renameFrameById(i as number, l as string),
      [id, label] as [number, string]);
  }

  frameLabel(frameIndex: number): Promise<string> {
    return this.page.evaluate((i) =>
      (window as never as { __fh_test: { frameLabel(i: number): string } })
        .__fh_test.frameLabel(i as number), frameIndex);
  }

  /** Every card the open sort view is showing (#400). */
  sortViewFrames(): Promise<string[]> {
    return this.page.evaluate(() =>
      (window as never as { __fh_test: { sortViewFrames(): string[] } })
        .__fh_test.sortViewFrames());
  }

  async openNeedsCard(frameIndex: number): Promise<void> {
    say(`${this.name}: opening the big NEEDS card on frame ${frameIndex + 1}`);
    await this.page.evaluate((i) =>
      (window as never as { __fh_test: { openNeedsCard(i: number): void } })
        .__fh_test.openNeedsCard(i as number), frameIndex);
  }

  async openNeedsTab(frameIndex: number, tabId: string): Promise<void> {
    say(`${this.name}: opening the ${tabId} tab on frame ${frameIndex + 1}`);
    await this.page.evaluate(([i, t]) =>
      (window as never as { __fh_test: { openNeedsTab(i: number, t: string): void } })
        .__fh_test.openNeedsTab(i as number, t as string),
      [frameIndex, tabId] as [number, string]);
  }

  needsTab(frameIndex: number): Promise<string | null> {
    return this.page.evaluate((i) =>
      (window as never as { __fh_test: { needsTab(i: number): string | null } })
        .__fh_test.needsTab(i as number), frameIndex);
  }

  needItems(tableId: string): Promise<string[]> {
    return this.page.evaluate((t) =>
      (window as never as { __fh_test: { needItems(t: string): string[] } })
        .__fh_test.needItems(t as string), tableId);
  }

  /** Choose a story flow: null for the project's, or a group's id. */
  async pickStoryFlow(groupId: number | null): Promise<void> {
    say(`${this.name}: choosing the ${groupId === null ? 'project' : `group ${groupId}`} story flow`);
    await this.page.evaluate((g) =>
      (window as never as { __fh_test: { pickStoryFlow(g: number | null): void } })
        .__fh_test.pickStoryFlow(g as number | null), groupId);
  }

  /** Every line of the SORT BY menu, as text. */
  sortMenuLines(): Promise<string[]> {
    return this.page.evaluate(() =>
      (window as never as { __fh_test: { sortMenuLines(): string[] } })
        .__fh_test.sortMenuLines());
  }

  /**
   * NAME THE ORDER WHENEVER YOU KNOW ITS NAME (9 Oct, run 346).
   *
   * These three take either the order's name or its place in the list. A place
   * is read at one moment and used at another, and in run 346 that gap was
   * enough: the iPad's break and shot move both went into the ALL order
   * instead of the barn's. A name cannot drift, and the app's own ADD BREAK
   * finds the order by its identity too — so a name is what a test gives.
   */
  moveInOrder(which: number | string, from: number, to: number): Promise<void> {
    return this.page.evaluate(([o, f, t]) =>
      (window as never as { __fh_test: { moveInOrder(o: number | string, f: number, t: number): void } })
        .__fh_test.moveInOrder(o as number | string, f as number, t as number),
      [which, from, to] as [number | string, number, number]);
  }

  addBreak(which: number | string, position: number, text: string): Promise<string> {
    return this.page.evaluate(([o, p, t]) =>
      (window as never as { __fh_test: { addBreak(o: number | string, p: number, t: string): string } })
        .__fh_test.addBreak(o as number | string, p as number, t as string),
      [which, position, text] as [number | string, number, string]);
  }

  moveBreak(which: number | string, breakIndex: number, toPosition: number): Promise<void> {
    return this.page.evaluate(([o, b, p]) =>
      (window as never as { __fh_test: { moveBreak(o: number | string, b: number, p: number): void } })
        .__fh_test.moveBreak(o as number | string, b as number, p as number),
      [which, breakIndex, toPosition] as [number | string, number, number]);
  }

  /** One shooting order written out flat: the frames in order with the breaks
   *  sitting between them, exactly as the sort view shows it. The simplest
   *  thing to hold two devices against. */
  async orderAsText(orderIndex = 0): Promise<string> {
    const s = await this.read();
    const o = s.orders[orderIndex];
    if (!o) return '(no order)';
    const out: string[] = [];
    for (let i = 0; i <= o.frames.length; i++) {
      for (const b of o.breaks.filter((x) => x.position === i)) out.push(`[${b.text}]`);
      if (i < o.frames.length) out.push(o.frames[i]);
    }
    return `${o.name}: ${out.join(' ')}`;
  }

  /** Where a named order sits in THIS device's list. The list is merged item by
   *  item, so two devices can hold the same orders in a different sequence —
   *  comparing order 0 with order 0 compares two different orders. Everything
   *  heavy should go by name. */
  async orderIndexOf(name: string): Promise<number> {
    return (await this.read()).orders.findIndex((o) => o.name === name);
  }

  /** One named order written out flat, breaks in place. */
  async orderTextByName(name: string): Promise<string> {
    const i = await this.orderIndexOf(name);
    return i < 0 ? '(not here)' : this.orderAsText(i);
  }

  /** A break in the project's story flow, or — with a group id — in that
   *  group's own story flow (#494/#496). */
  addStoryBreak(position: number, text: string, groupId: number | null = null): Promise<string> {
    return this.page.evaluate(([p, t, g]) =>
      (window as never as { __fh_test: { addStoryBreak(p: number, t: string, g: number | null): string } })
        .__fh_test.addStoryBreak(p as number, t as string, g as number | null),
      [position, text, groupId] as [number, string, number | null]);
  }

  /** Name a break as typing in its box does. orderId: '__storyflow__',
   *  '__storyflow__:<group id>', or a shooting order's id. */
  renameBreak(orderId: string, breakId: string, text: string): Promise<void> {
    return this.page.evaluate(([o, b, t]) =>
      (window as never as { __fh_test: { renameBreak(o: string, b: string, t: string): void } })
        .__fh_test.renameBreak(o as string, b as string, t as string),
      [orderId, breakId, text] as [string, string, string]);
  }

  /** The story flow written out flat: frames in order with the breaks between
   *  them, exactly as the screen shows it. The project's flow, or one group's:
   *  each has only its own breaks (#494). */
  async storyFlowAsText(groupId: number | null = null): Promise<string> {
    const s = await this.read();
    const labels = groupId === null
      ? s.frames.map((f) => f.label)
      : (s.groups.find((g) => g.id === groupId)?.frames ?? []);
    const out: string[] = [];
    for (let i = 0; i <= labels.length; i++) {
      for (const b of s.storyBreaks.filter((x) => x.position === i && (x.groupId ?? null) === groupId)) out.push(`[${b.text}]`);
      if (i < labels.length) out.push(labels[i]);
    }
    return out.join(' ');
  }

  newSetup(name: string): Promise<string> {
    return this.page.evaluate((n) =>
      (window as never as { __fh_test: { newSetup(n: string): string } })
        .__fh_test.newSetup(n as string), name);
  }

  deleteFrame(index: number): Promise<void> {
    return this.page.evaluate((i) =>
      (window as never as { __fh_test: { deleteFrame(i: number): void } })
        .__fh_test.deleteFrame(i as number), index);
  }

  async hideFrame(index: number): Promise<void> {
    say(`${this.name}: hiding shot ${index + 1}`);
    await this.page.evaluate((i) =>
      (window as never as { __fh_test: { hideFrame(i: number): void } })
        .__fh_test.hideFrame(i as number), index);
  }

  /** Move a shot by pressing the app's own arrow (arm, move, DONE). */
  async moveShot(index: number, direction: 'up' | 'down', steps = 1): Promise<void> {
    say(`${this.name}: moving shot ${index + 1} ${direction} ${steps} place${steps === 1 ? '' : 's'}`);
    await this.page.evaluate(([i, d, n]) =>
      (window as never as { __fh_test: { moveShot(i: number, d: 'up' | 'down', n: number): void } })
        .__fh_test.moveShot(i as number, d as 'up' | 'down', n as number), [index, direction, steps] as [number, 'up' | 'down', number]);
  }

  /** Type into the text box under a shot and leave it — as a person does. */
  async typeUnder(index: number, text: string): Promise<void> {
    say(`${this.name}: typing under shot ${index + 1}: "${text}"`);
    const fid = await this.page.evaluate((i) =>
      (window as never as { __fh_test: { frameIdAt(i: number): number } })
        .__fh_test.frameIdAt(i as number), index);
    const pressPicTxt = () => this.page.evaluate((i) =>
      (window as never as { __fh_test: { pressPicTxt(i: number): void } })
        .__fh_test.pressPicTxt(i as number), index);
    // The VISIBLE box: a card can be drawn in more than one place (a hidden
    // grid keeps its own copy), and the first copy in the page is not always
    // the one on screen (run 261, a portrait project).
    const box = this.page.locator(`textarea.frame-text-edit[data-textfid="${fid}"]:visible`).first();
    // A pull landing between the press and the typing redraws the card as it
    // was — showing the picture again (run 259, part 10). A person presses
    // PIC/TXT once more; so does this, up to three times.
    let shown = false;
    for (let attempt = 0; attempt < 3 && !shown; attempt++) {
      await pressPicTxt();                                 // PIC/TXT → the text box shows
      shown = await box.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false);
      if (!shown) say(`${this.name}: the text box did not show (try ${attempt + 1}) — pressing PIC/TXT again`);
    }
    await box.fill(text, { timeout: 10_000 });   // a box that is there but not usable must say so, not hang
    await box.blur();                                      // leaving the box pushes
    await pressPicTxt();                                   // and back to the picture
  }

  // ── PART 3 (#509): pictures, drawings, versions, stars, written text ──

  // ── PART 9 (#515): restore points, delete, recover ──
  async saveRestorePoint(label: string): Promise<void> {
    say(`${this.name}: SAVE RESTORE POINT "${label}"`);
    await this.page.evaluate((l) => (window as never as { __fh_test: { saveRestorePoint(l: string): Promise<void> } }).__fh_test.saveRestorePoint(l as string), label);
  }
  async deleteRestorePoint(id: string): Promise<void> {
    say(`${this.name}: deleting the saved restore point ${id.slice(0, 8)}`);
    await this.page.evaluate((i) => (window as never as { __fh_test: { deleteRestorePoint(i: string): Promise<void> } }).__fh_test.deleteRestorePoint(i as string), id);
  }
  async makeRestorePoint(): Promise<void> {
    say(`${this.name}: making a restore point`);
    await this.page.evaluate(() => (window as never as { __fh_test: { makeRestorePoint(): Promise<void> } }).__fh_test.makeRestorePoint());
  }
  restorePoints(): Promise<Array<{ id: string; created_at: number; reason?: string; label?: string | null }>> {
    return this.page.evaluate(() => (window as never as { __fh_test: { restorePoints(): Promise<never> } }).__fh_test.restorePoints());
  }
  async restoreTo(snapshotId: string): Promise<void> {
    say(`${this.name}: restoring to point ${snapshotId.slice(0, 8)}`);
    await this.page.evaluate((id) => (window as never as { __fh_test: { restoreTo(id: string): Promise<void> } }).__fh_test.restoreTo(id as string), snapshotId);
  }
  async deleteThisProject(): Promise<void> {
    say(`${this.name}: deleting the open project`);
    await this.page.evaluate(() => (window as never as { __fh_test: { deleteThisProject(): Promise<void> } }).__fh_test.deleteThisProject());
  }
  /** Strip the settings memory from this device's save (22 Sept). */
  async forgetSettingsMemoryInSave(): Promise<number> {
    say(`${this.name}: the save loses its settings memory`);
    return this.page.evaluate(() => (window as never as { __fh_test: { forgetSettingsMemoryInSave(): Promise<number> } }).__fh_test.forgetSettingsMemoryInSave());
  }
  /** DELETE NOW (#533): the list's Delete now, after its confirm. */
  async deleteProjectNow(projectId: string): Promise<void> {
    say(`${this.name}: DELETE NOW on project ${projectId.slice(0, 8)}`);
    await this.page.evaluate((id) => (window as never as { __fh_test: { deleteProjectNow(id: string): Promise<void> } }).__fh_test.deleteProjectNow(id as string), projectId);
  }
  /** The storage meter as the app holds it (#533). */
  async storage(): Promise<{ figure: { used: number; limit: number } | null; full: boolean; noticedStep: number }> {
    return this.page.evaluate(() => (window as never as { __fh_test: { storage(): { figure: { used: number; limit: number } | null; full: boolean; noticedStep: number } } }).__fh_test.storage());
  }
  /** Open the project list and read its storage line and colour, then close it (#533). */
  async readStorageLine(): Promise<{ text: string; red: boolean }> {
    await this.page.evaluate(() => { void (window as never as { __fh_test: { openProjectList(): Promise<void> } }).__fh_test.openProjectList(); });
    const line = this.page.locator('#projectListStorage');
    await this.page.waitForFunction(() => (document.getElementById('projectListStorage')?.textContent ?? '').includes('Storage'), undefined, { timeout: 15_000 });
    const text = (await line.textContent()) ?? '';
    const color = await line.evaluate((e) => getComputedStyle(e).color);
    await this.page.locator('#projectListClose').click();
    say(`   the list says "${text}" (${color})`);
    return { text, red: color === 'rgb(213, 38, 50)' };
  }
  /** How many "Delete now" the list offers in Edit mode, on live and on greyed rows (#533). */
  async countDeleteNow(): Promise<{ live: number; deleted: number }> {
    await this.page.evaluate(() => { void (window as never as { __fh_test: { openProjectList(): Promise<void> } }).__fh_test.openProjectList(); });
    await this.page.waitForFunction(() => (document.getElementById('projectListStorage')?.textContent ?? '').includes('Storage'), undefined, { timeout: 15_000 });
    await this.page.locator('#projectListEdit').click();
    await this.page.waitForTimeout(300);
    const counts = await this.page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('#projectListContent .project-list-row'));
      let live = 0, deleted = 0;
      for (const r of rows) {
        const n = r.querySelectorAll('.project-list-delete-now').length;
        if ((r as HTMLElement).style.opacity === '0.35') deleted += n; else live += n;
      }
      return { live, deleted };
    });
    await this.page.locator('#projectListClose').click();   // leaves Edit mode
    await this.page.locator('#projectListClose').click();   // closes
    say(`   Delete now offered on ${counts.live} live and ${counts.deleted} greyed row(s)`);
    return counts;
  }
  async recoverProject(projectId: string): Promise<void> {
    say(`${this.name}: recovering project ${projectId.slice(0, 8)}`);
    await this.page.evaluate((id) => (window as never as { __fh_test: { recoverProject(id: string): Promise<void> } }).__fh_test.recoverProject(id as string), projectId);
  }
  /** The server's list, deleted ones included, with their state. */
  static async projectsWithState(token: string): Promise<Array<{ name: string; deleted: boolean }>> {
    const res = await fetch(`${API}/projects`, { headers: { Authorization: `Bearer ${token}` } });
    const body = await res.json() as { projects: Array<{ name: string; deleted_at: number | null }> };
    return body.projects.map((p) => ({ name: p.name, deleted: !!p.deleted_at })).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Run an export through the app's own window and catch the file it saves.
   *  Returns the file name and its first bytes and size, for the test to judge. */
  async exportAndCatch(kind: string): Promise<{ name: string; size: number; head: string }> {
    say(`${this.name}: export ${kind}`);
    const [download] = await Promise.all([
      this.page.waitForEvent('download', { timeout: 120_000 }),
      this.page.evaluate((k) =>
        (window as never as { __fh_test: { exportVia(k: string): void } }).__fh_test.exportVia(k as string), kind),
    ]);
    const path = await download.path();
    if (!path) throw new Error(`${kind}: the download had no file`);
    const buf = fs.readFileSync(path);
    const head = buf.subarray(0, 4).toString('latin1');
    say(`   ${download.suggestedFilename()} · ${Math.round(buf.length / 1024)} KB · starts "${head.replace(/[^\x20-\x7e]/g, '.')}"`);
    return { name: download.suggestedFilename(), size: buf.length, head };
  }

  async deleteOrder(orderIndex: number): Promise<void> {
    say(`${this.name}: deleting shooting order ${orderIndex + 1}`);
    await this.page.evaluate((i) =>
      (window as never as { __fh_test: { deleteOrder(i: number): void } }).__fh_test.deleteOrder(i as number), orderIndex);
  }

  // ── PART 5 (#513): groups ──
  async editGroup(groupId: number, name: string, frameIndexes: number[]): Promise<void> {
    say(`${this.name}: group ${groupId} → "${name}" with shots ${frameIndexes.map((i) => i + 1).join(',')}`);
    await this.page.evaluate(([g, n, f]) =>
      (window as never as { __fh_test: { editGroup(g: number, n: string, f: number[]): void } })
        .__fh_test.editGroup(g as number, n as string, f as number[]), [groupId, name, frameIndexes] as [number, string, number[]]);
  }
  async deleteGroup(groupId: number): Promise<void> {
    say(`${this.name}: deleting group ${groupId}`);
    await this.page.evaluate((g) =>
      (window as never as { __fh_test: { deleteGroup(g: number): void } }).__fh_test.deleteGroup(g as number), groupId);
  }
  async hideInGroup(frameIndex: number): Promise<void> {
    say(`${this.name}: hiding place ${frameIndex + 1} inside the group`);
    await this.page.evaluate((i) =>
      (window as never as { __fh_test: { hideInGroup(i: number): void } }).__fh_test.hideInGroup(i as number), frameIndex);
  }
  async removeFromGroup(frameIndex: number): Promise<void> {
    say(`${this.name}: taking place ${frameIndex + 1} out of the group`);
    await this.page.evaluate((i) =>
      (window as never as { __fh_test: { removeFromGroup(i: number): void } }).__fh_test.removeFromGroup(i as number), frameIndex);
  }
  async dragInSortView(fromIndex: number, toIndex: number): Promise<void> {
    say(`${this.name}: dragging place ${fromIndex + 1} to place ${toIndex + 1} in the sort view`);
    await this.page.evaluate(([a, b]) =>
      (window as never as { __fh_test: { dragInSortView(a: number, b: number): Promise<void> } })
        .__fh_test.dragInSortView(a as number, b as number), [fromIndex, toIndex] as [number, number]);
  }

  /** The sort view's own ▲/▼ on a shot (#512). */
  async pressSortArrow(frameIndex: number, direction: 'up' | 'down'): Promise<void> {
    say(`${this.name}: ${direction} arrow on shot ${frameIndex + 1} in the sort view`);
    await this.page.evaluate(([i, d]) =>
      (window as never as { __fh_test: { pressSortArrow(i: number, d: 'up' | 'down'): void } })
        .__fh_test.pressSortArrow(i as number, d as 'up' | 'down'), [frameIndex, direction] as [number, 'up' | 'down']);
  }

  /** Menu > Customise > Save with these names (#510). */
  async customise(values: Record<string, string>): Promise<void> {
    say(`${this.name}: Customise → ${Object.entries(values).map(([k, v]) => `${k}=${v}`).join(' ')}`);
    await this.page.evaluate((v) =>
      (window as never as { __fh_test: { customise(v: Record<string, string>): void } }).__fh_test.customise(v as Record<string, string>), values);
  }

  // ── PART 4 (#509): needs and notes through their own buttons and boxes ──
  async showNeeds(): Promise<void> {
    say(`${this.name}: showing the NEEDS column`);
    await this.page.evaluate(() => (window as never as { __fh_test: { showNeeds(): void } }).__fh_test.showNeeds());
    await this.page.waitForTimeout(300);
  }
  async showNotes(): Promise<void> {
    say(`${this.name}: showing the NOTES column`);
    await this.page.evaluate(() => (window as never as { __fh_test: { showNotes(): void } }).__fh_test.showNotes());
    await this.page.waitForTimeout(300);
  }
  needsLayout(): Promise<Array<{ id: string; name: string; tables: Array<{ id: string; name: string; type: string; items: Array<{ id: string; name: string }> }> }>> {
    return this.page.evaluate(() => (window as never as { __fh_test: { needsLayout(): never } }).__fh_test.needsLayout());
  }
  async pressNeedsTab(index: number, tabId: string): Promise<void> {
    await this.page.evaluate(([i, t]) =>
      (window as never as { __fh_test: { pressNeedsTab(i: number, t: string): void } }).__fh_test.pressNeedsTab(i as number, t as string),
      [index, tabId] as [number, string]);
  }
  async pressNeed(index: number, itemId: string, what = itemId): Promise<void> {
    say(`${this.name}: ticks ${what} on shot ${index + 1}`);
    await this.page.evaluate(([i, t]) =>
      (window as never as { __fh_test: { pressNeed(i: number, t: string): void } }).__fh_test.pressNeed(i as number, t as string),
      [index, itemId] as [number, string]);
  }
  async setNeedCounter(index: number, itemId: string, n: number, what = itemId): Promise<void> {
    say(`${this.name}: ${what} = ${n} on shot ${index + 1}`);
    await this.page.evaluate(([i, t, k]) =>
      (window as never as { __fh_test: { setNeedCounter(i: number, t: string, k: number): void } }).__fh_test.setNeedCounter(i as number, t as string, k as number),
      [index, itemId, n] as [number, string, number]);
  }
  async typeNote(index: number, text: string): Promise<void> {
    say(`${this.name}: note on shot ${index + 1}: "${text}"`);
    await this.page.evaluate(([i, t]) =>
      (window as never as { __fh_test: { typeNote(i: number, t: string): void } }).__fh_test.typeNote(i as number, t as string),
      [index, text] as [number, string]);
  }

  /** Press the strip's button so its cards are on the page. */
  async showStrip(strip: string): Promise<void> {
    say(`${this.name}: showing the ${strip} strip`);
    await this.page.evaluate((st) =>
      (window as never as { __fh_test: { showStrip(st: string): void } }).__fh_test.showStrip(st as string), strip);
    await this.page.waitForTimeout(300);
  }

  /** Press UPLOAD and hand the app's own file chooser a small picture. */
  async uploadPicture(index: number, strip: 'main' | string, pngBase64: string): Promise<void> {
    await this.uploadPictures(index, strip, [pngBase64]);
  }

  /** SEVERAL PICTURES AT ONCE (#533): on a version strip each opens a version
   *  of its own, in one push — the way the load sheet takes a handful of files. */
  async uploadPictures(index: number, strip: 'main' | string, pngsBase64: string[]): Promise<void> {
    say(`${this.name}: UPLOAD ${pngsBase64.length === 1 ? '' : `${pngsBase64.length} pictures `}on shot ${index + 1} (${strip})`);
    const press = () => this.page.evaluate(([i, st]) =>
      (window as never as { __fh_test: { pressUpload(i: number, st: string): void } })
        .__fh_test.pressUpload(i as number, st as string), [index, strip] as [number, string]);
    let chooser;
    if (strip === 'main') {
      [chooser] = await Promise.all([this.page.waitForEvent('filechooser', { timeout: 10_000 }), press()]);
    } else {
      // A version strip's LOAD opens the load sheet first on a desktop (#527):
      // drop zone and a "Choose from your files…" button — the simulator
      // presses the button the person presses. On a touch device (the
      // simulator's iPad) the picker opens straight away.
      const waiting = this.page.waitForEvent('filechooser', { timeout: 10_000 });
      await press();
      const choose = this.page.locator('#loadPicturesSheet .load-choose-btn');
      if (await choose.isVisible().catch(() => false)) await choose.click();
      chooser = await waiting;
    }
    await chooser.setFiles(pngsBase64.map((b, i) =>
      ({ name: `picture${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(b, 'base64') })));
  }

  /**
   * PICTURES CHOSEN WHILE A SYNC LANDS (#533, run 307). The picker is open,
   * the OTHER device changes a shot and pushes, this device pulls — and only
   * then are the files handed over. The pull used to clear the card LOAD was
   * pressed on, and the pictures were dropped without a word.
   */
  async uploadPicturesDuringPull(index: number, strip: string, pngsBase64: string[], other: Device): Promise<void> {
    say(`${this.name}: UPLOAD ${pngsBase64.length} pictures on shot ${index + 1} (${strip}) — a pull lands while the picker is open`);
    const press = () => this.page.evaluate(([i, st]) =>
      (window as never as { __fh_test: { pressUpload(i: number, st: string): void } })
        .__fh_test.pressUpload(i as number, st as string), [index, strip] as [number, string]);
    const waiting = this.page.waitForEvent('filechooser', { timeout: 10_000 });
    await press();
    const choose = this.page.locator('#loadPicturesSheet .load-choose-btn');
    if (await choose.isVisible().catch(() => false)) await choose.click();
    const chooser = await waiting;
    // The picker is open. Now the world moves on.
    const mark = await this.mark();
    await other.renameFrame(index === 0 ? 1 : 0, 'MEANWHILE');
    await other.push();
    await other.settle();
    await this.startPullWithoutWaiting();
    await this.waitForLogAfter(mark, 'arrangement arrived', 30_000);
    // ...and only then does the person press Open in the picker.
    await chooser.setFiles(pngsBase64.map((b, i) =>
      ({ name: `picture${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(b, 'base64') })));
  }

  async pressStar(index: number, strip: string, versionIndex: number): Promise<void> {
    say(`${this.name}: star on shot ${index + 1} ${strip} version ${versionIndex + 1}`);
    await this.page.evaluate(([i, st, v]) =>
      (window as never as { __fh_test: { pressStar(i: number, st: string, v: number): void } })
        .__fh_test.pressStar(i as number, st as string, v as number), [index, strip, versionIndex] as [number, string, number]);
  }

  async pressNewVersion(index: number, strip: string): Promise<void> {
    say(`${this.name}: + on shot ${index + 1} ${strip}`);
    await this.page.evaluate(([i, st]) =>
      (window as never as { __fh_test: { pressNewVersion(i: number, st: string): void } })
        .__fh_test.pressNewVersion(i as number, st as string), [index, strip] as [number, string]);
  }

  /** Move a version one place left/right — the overview's ◀ ▶ (#531). */
  async moveVersion(index: number, strip: string, versionIndex: number, dir: 'left' | 'right'): Promise<void> {
    say(`${this.name}: moving shot ${index + 1} ${strip} version ${versionIndex + 1} ${dir}`);
    await this.page.evaluate(([i, st, v, d]) =>
      (window as never as { __fh_test: { moveVersion(i: number, st: string, v: number, d: string): void } })
        .__fh_test.moveVersion(i as number, st as string, v as number, d as string), [index, strip, versionIndex, dir] as [number, string, number, string]);
  }

  async hideVersion(index: number, strip: string, versionIndex: number): Promise<void> {
    say(`${this.name}: hiding shot ${index + 1} ${strip} version ${versionIndex + 1}`);
    await this.page.evaluate(([i, st, v]) =>
      (window as never as { __fh_test: { hideVersion(i: number, st: string, v: number): Promise<void> } })
        .__fh_test.hideVersion(i as number, st as string, v as number), [index, strip, versionIndex] as [number, string, number]);
  }

  /** Cross-swipe the MAIN card to a VERSN version (the MAIN view must be on). */
  async crossShow(index: number, versionIndex: number): Promise<void> {
    say(`${this.name}: cross-swiping shot ${index + 1}'s main card to version ${versionIndex + 1}`);
    await this.page.evaluate(([i, v]) =>
      (window as never as { __fh_test: { crossShow(i: number, v: number): void } })
        .__fh_test.crossShow(i as number, v as number), [index, versionIndex] as [number, number]);
    await this.page.waitForTimeout(200);
  }

  async deleteOnMainCard(index: number): Promise<void> {
    say(`${this.name}: HIDE on shot ${index + 1}'s cross-swiped main card → DELETE → Yes`);
    await this.page.evaluate((i) =>
      (window as never as { __fh_test: { deleteOnMainCard(i: number): Promise<void> } })
        .__fh_test.deleteOnMainCard(i as number), index);
  }

  async openBigViewWithButtons(frameIndex: number, strip: string, versionIndex: number): Promise<void> {
    say(`${this.name}: opening the big view with its buttons on shot ${frameIndex + 1} ${strip} version ${versionIndex + 1}`);
    await this.page.evaluate(([i, s, v]) =>
      (window as never as { __fh_test: { openBigViewWithButtons(i: number, s: string, v: number): void } })
        .__fh_test.openBigViewWithButtons(i as number, s as string, v as number),
      [frameIndex, strip, versionIndex] as [number, string, number]);
    await this.page.waitForTimeout(400);
  }

  async deleteInBigView(): Promise<void> {
    say(`${this.name}: Hide in the big view → DELETE → Yes`);
    await this.page.evaluate(() =>
      (window as never as { __fh_test: { deleteInBigView(): Promise<void> } }).__fh_test.deleteInBigView());
  }

  async deleteVersion(index: number, strip: string, versionIndex: number): Promise<void> {
    say(`${this.name}: DELETING shot ${index + 1} ${strip} version ${versionIndex + 1}`);
    await this.page.evaluate(([i, st, v]) =>
      (window as never as { __fh_test: { deleteVersion(i: number, st: string, v: number): Promise<void> } })
        .__fh_test.deleteVersion(i as number, st as string, v as number), [index, strip, versionIndex] as [number, string, number]);
  }

  async writeOnCard(index: number, strip: 'main' | string, versionIndex: number, text: string): Promise<void> {
    say(`${this.name}: writing "${text}" on shot ${index + 1} ${strip}${strip === 'main' ? '' : ` version ${versionIndex + 1}`}`);
    await this.page.evaluate(([i, st, v, t]) =>
      (window as never as { __fh_test: { writeOnCard(i: number, st: string, v: number, t: string): Promise<void> } })
        .__fh_test.writeOnCard(i as number, st as string, v as number, t as string),
      [index, strip, versionIndex, text] as [number, string, number, string]);
  }

  async openWriteBox(index: number, strip: 'main' | string, versionIndex: number): Promise<void> {
    say(`${this.name}: opens the WRITE box on shot ${index + 1} ${strip} and leaves it open`);
    await this.page.evaluate(([i, st, v]) =>
      (window as never as { __fh_test: { openWriteBox(i: number, st: string, v: number): void } })
        .__fh_test.openWriteBox(i as number, st as string, v as number), [index, strip, versionIndex] as [number, string, number]);
  }

  async finishWriteBox(text: string): Promise<void> {
    say(`${this.name}: types "${text}" into the open WRITE box and presses OK`);
    await this.page.evaluate((t) =>
      (window as never as { __fh_test: { finishWriteBox(t: string): Promise<void> } }).__fh_test.finishWriteBox(t), text);
  }

  async textOnCard(index: number, strip: 'main' | string, versionIndex: number): Promise<string> {
    return this.page.evaluate(([i, st, v]) =>
      (window as never as { __fh_test: { textOnCard(i: number, st: string, v: number): string } })
        .__fh_test.textOnCard(i as number, st as string, v as number), [index, strip, versionIndex] as [number, string, number]);
  }

  async unhideFrame(index: number): Promise<void> {
    say(`${this.name}: un-hiding shot ${index + 1}`);
    await this.page.evaluate((i) =>
      (window as never as { __fh_test: { unhideFrame(i: number): void } })
        .__fh_test.unhideFrame(i as number), index);
  }

  push(): Promise<void> {
    return this.page.evaluate(() =>
      (window as never as { __fh_test: { push(): Promise<void> } }).__fh_test.push());
  }

  read(): Promise<{
    projectId: string | null;
    projectName: string | null;
    frames: Array<{ id: string; serverFrameId?: string; label: string; text: string }>;
    categories: string[];
    setups: string[];
    storyBreaks: Array<{ id: string; text: string; position: number; groupId: number | null }>;
    unsent: string[];
    groups: Array<{ id: number; name: string; frames: string[]; hidden: string[] }>;
    orders: Array<{
      id: string; name: string; frames: string[];
      breaks: Array<{ id: string; text: string; position: number }>;
    }>;
  }> {
    return this.page.evaluate(() =>
      (window as never as { __fh_test: { read(): never } }).__fh_test.read());
  }

  /** The frames in order, as text — the simplest thing to compare between two
   *  devices, and the thing the user actually looks at. */
  async storyboard(): Promise<string> {
    const s = await this.read();
    return s.frames.map((f) => `${f.label}:${f.text}`).join(' | ');
  }

  // --- the log -------------------------------------------------------------

  /** Every line the app has written to its sync log, newest first. */
  /** How many seconds this page's timers have actually run since it opened. */
  ticks(): Promise<number> {
    return this.page.evaluate(() => (window as unknown as { __ticks: number }).__ticks);
  }

  async log(): Promise<string[]> {
    return this.page.$$eval('[data-line]', (els) => els.map((e) => e.textContent ?? ''));
  }

  /** Wait until the log contains a line with this text. Fails with the whole log
   *  attached, so a failure is readable without re-running anything. */
  async waitForLog(needle: string, timeoutMs = 30_000): Promise<void> {
    say(`${this.name}: waiting for the log to say "${needle}"`);
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const lines = await this.log();
      if (lines.some((l) => l.includes(needle))) { say(`${this.name}: …said it`); return; }
      if (Date.now() > deadline) {
        throw new Error(`[${this.name}] waited ${timeoutMs}ms for "${needle}".\nLog was:\n`
          + lines.slice(0, 40).map((l) => '  ' + l).join('\n'));
      }
      await this.page.waitForTimeout(250);
    }
  }

  /**
   * WAIT FOR A LINE THAT IS NOT THERE YET.
   *
   * `waitForLog` matches ANY line, including one written minutes ago — the log
   * is cumulative. So `push(); waitForLog('push OK')` returns instantly on the
   * strength of the PREVIOUS push, and the test carries on before the thing it
   * is waiting for has happened. It waits for nothing and reports success.
   *
   * That is how #312 first "failed": the test ran its checks 0.1 seconds after
   * asking for a push, because a 'push OK' from six seconds earlier was still
   * in the log.
   *
   * This one remembers what the log already said, and only counts a line that
   * appears afterwards.
   */
  /**
   * Everything the log says RIGHT NOW, to be handed to `waitForLogAfter`.
   *
   * Take this BEFORE the thing you are about to do. `waitForFreshLog` takes its
   * own snapshot when it is called, which is a moment too late: reconnecting a
   * device can produce "back online" before the next line of the test runs, and
   * the line it is waiting for is then already in the "before" picture and
   * ignored. The test waits thirty seconds for something that has happened.
   */
  async mark(): Promise<string[]> {
    return this.log();
  }

  /**
   * Wait until there is one MORE line saying this than there was at `before`.
   *
   * Counting, not matching. The first version asked "is there a line saying
   * this that I had not seen?" — and the log stamps lines to the second, so two
   * pushes inside the same second produce two lines with identical text. The
   * second one looked like the first and did not count, and the test waited
   * thirty seconds for something that had already happened twice.
   */
  async waitForLogAfter(before: string[], needle: string,
                        timeoutMs = 30_000): Promise<void> {
    const had = before.filter((l) => l.includes(needle)).length;
    say(`${this.name}: waiting for a NEW line saying "${needle}"`);
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const lines = await this.log();
      if (lines.filter((l) => l.includes(needle)).length > had) {
        say(`${this.name}: …said it`); return;
      }
      if (Date.now() > deadline) {
        throw new Error(`[${this.name}] waited ${timeoutMs}ms for a NEW "${needle}".\nLog was:\n`
          + lines.slice(0, 40).map((l) => '  ' + l).join('\n'));
      }
      await this.page.waitForTimeout(250);
    }
  }

  async waitForFreshLog(needle: string, timeoutMs = 30_000): Promise<void> {
    const before = new Set(await this.log());
    say(`${this.name}: waiting for a NEW line saying "${needle}"`);
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const lines = await this.log();
      if (lines.some((l) => l.includes(needle) && !before.has(l))) {
        say(`${this.name}: …said it`); return;
      }
      if (Date.now() > deadline) {
        throw new Error(`[${this.name}] waited ${timeoutMs}ms for a NEW "${needle}".\nLog was:\n`
          + lines.slice(0, 40).map((l) => '  ' + l).join('\n'));
      }
      await this.page.waitForTimeout(250);
    }
  }

  /** Nothing in the log may say this. Used for the faults that were silent for
   *  days — a crash inside a pull, a device stuck holding a pull back. */
  async expectNeverInLog(needle: string): Promise<void> {
    const lines = await this.log();
    const hit = lines.find((l) => l.includes(needle));
    expect(hit, `[${this.name}] log should not contain "${needle}", but had:\n  ${hit}`)
      .toBeUndefined();
  }

  /** Touch the page, because the heartbeat only runs while a device is being
   *  used — the same reason a real iPad on the table stays quiet. */
  /**
   * A person turning to this device and touching it.
   *
   * BRINGS THE WINDOW TO THE FRONT FIRST (#366). The app deliberately listens
   * only while its window has focus, which is right — a device nobody is looking
   * at has no reason to be kept up to date. But two browser windows cannot both
   * be in front, so a nudge that only moved the mouse left the other device deaf
   * and made it look as though work had been lost. It had not: nobody was there.
   */
  async nudge(): Promise<void> {
    await this.page.bringToFront();
    await this.page.mouse.move(10 + Math.random() * 40, 10 + Math.random() * 40);
    await this.page.waitForTimeout(200);
  }

  /** Wait until both devices show the same storyboard, nudging as a person
   *  would. This is the only question that really matters: do they agree? */
  /**
   * ONE DEVICE AT A TIME, AS A PERSON DOES (#496, runs 163–173).
   *
   * The waits used to wake BOTH devices every second. A device that is awake
   * heartbeats, and a device that sees the other's heartbeat locks itself:
   * "your Desktop is working on this project — please wait 10 sec". So the
   * receiving device sat behind that lock for the whole minute, and the log
   * showed nothing, because it does nothing while locked. That is the lock
   * doing its job. A person puts one device down before picking up the other
   * — so this wakes one for fifteen seconds, then the other.
   */
  static async nudgeOneAtATime(a: Device, b: Device): Promise<void> {
    // THIRTY SECONDS EACH, not fifteen (run 176). The lock clears only after the
    // other device's heartbeat is ten seconds old AND the locked device has
    // polled since (every five seconds) — fifteen-second turns left it locked
    // almost the whole time. The receiving device (b) goes first.
    const which = Math.floor(Date.now() / 30_000) % 2 === 0 ? b : a;
    await which.nudge();
  }

  static async waitUntilTheyAgree(a: Device, b: Device, timeoutMs = 60_000): Promise<string> {
    say(`waiting for ${a.name} and ${b.name} to show the same thing…`);
    const deadline = Date.now() + timeoutMs;
    let last = '';
    for (;;) {
      await Device.nudgeOneAtATime(a, b);
      const [x, y] = [await a.storyboard(), await b.storyboard()];
      if (x === y) { say(`they agree: ${x.slice(0, 70)}`); return x; }
      last = `\n  ${a.name}: ${x}\n  ${b.name}: ${y}`;
      if (Date.now() > deadline) {
        throw new Error(`the two devices never agreed within ${timeoutMs}ms:${last}\n\n`
          + `${a.name} log:\n${(await a.log()).slice(0, 25).map((l) => '  ' + l).join('\n')}\n\n`
          + `${b.name} log:\n${(await b.log()).slice(0, 25).map((l) => '  ' + l).join('\n')}`);
      }
      await a.page.waitForTimeout(500);
    }
  }

  /** The same question as waitUntilTheyAgree, asked about a shooting order:
   *  the frames in order with the breaks between them. */
  /** The same question, asked about an order BY NAME rather than by its place
   *  in the list — which is the only safe way once there are several. */
  static async waitUntilNamedOrdersAgree(a: Device, b: Device, name: string,
                                         timeoutMs = 60_000): Promise<string> {
    say(`waiting for ${a.name} and ${b.name} to show the same "${name}"…`);
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      await Device.nudgeOneAtATime(a, b);
      const [x, y] = [await a.orderTextByName(name), await b.orderTextByName(name)];
      if (x === y && x !== '(not here)') { say(`they agree: ${x.slice(0, 80)}`); return x; }
      if (Date.now() > deadline) {
        throw new Error(`the two devices never agreed on "${name}" within ${timeoutMs}ms:`
          + `\n  ${a.name}: ${x}\n  ${b.name}: ${y}\n\n`
          + `${a.name} log:\n${(await a.log()).slice(0, 25).map((l) => '  ' + l).join('\n')}\n\n`
          + `${b.name} log:\n${(await b.log()).slice(0, 25).map((l) => '  ' + l).join('\n')}`);
      }
      await a.page.waitForTimeout(500);
    }
  }

  /** The same question again, asked about a group — which is the story flow
   *  when you are inside one. */
  static async waitUntilGroupsAgree(a: Device, b: Device, groupId: number,
                                    timeoutMs = 60_000): Promise<string> {
    say(`waiting for ${a.name} and ${b.name} to show the same group…`);
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      await Device.nudgeOneAtATime(a, b);
      const [x, y] = [await a.groupAsText(groupId), await b.groupAsText(groupId)];
      if (x === y && x !== '(no group)') { say(`they agree: ${x.slice(0, 80)}`); return x; }
      if (Date.now() > deadline) {
        throw new Error(`the two devices never agreed on the group within ${timeoutMs}ms:`
          + `\n  ${a.name}: ${x}\n  ${b.name}: ${y}\n\n`
          + `${a.name} log:\n${(await a.log()).slice(0, 25).map((l) => '  ' + l).join('\n')}\n\n`
          + `${b.name} log:\n${(await b.log()).slice(0, 25).map((l) => '  ' + l).join('\n')}`);
      }
      await a.page.waitForTimeout(500);
    }
  }

  static async waitUntilOrdersAgree(a: Device, b: Device, orderIndex = 0,
                                    timeoutMs = 60_000): Promise<string> {
    say(`waiting for ${a.name} and ${b.name} to show the same shooting order…`);
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      await Device.nudgeOneAtATime(a, b);
      const [x, y] = [await a.orderAsText(orderIndex), await b.orderAsText(orderIndex)];
      if (x === y && x !== '(no order)') { say(`they agree: ${x.slice(0, 80)}`); return x; }
      if (Date.now() > deadline) {
        throw new Error(`the two devices never agreed on the shooting order within `
          + `${timeoutMs}ms:\n  ${a.name}: ${x}\n  ${b.name}: ${y}\n`
          + `  timers: ${a.name} ${await a.ticks()} ticks · ${b.name} ${await b.ticks()} ticks\n`
          + `  project open: ${a.name} ${(await a.read()).projectId} · ${b.name} ${(await b.read()).projectId}\n\n`
          + `${a.name} log:\n${(await a.log()).slice(0, 25).map((l) => '  ' + l).join('\n')}\n\n`
          + `${b.name} log:\n${(await b.log()).slice(0, 25).map((l) => '  ' + l).join('\n')}`);
      }
      await a.page.waitForTimeout(500);
    }
  }

  async close(): Promise<void> { await this.ctx.close(); }
}
