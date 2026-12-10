// A STAR SHOWS AT ONCE IN THE VERSIONS VIEW (10 December, Roman, in the App Store
// app: "I also cannot add stars in VERSIONS… the stars appeared then later").
//
// His log: every tap set the star and sent it — and nothing was drawn. The cards
// of the strip views are in the page there too, unseen; drawing those counted as
// "drawn" and the row on screen was left as it was.
//
//     npm run t -- -g "star in the VERSIONS view"

import { test, expect } from '@playwright/test';
import { deflateSync } from 'zlib';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 180_000 });

function colourPng(r: number, g: number, b: number): string {
  const W = 48, H = 32;
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) { raw[y * (W * 3 + 1)] = 0; for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; } }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf: Buffer) => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

test('a star in the VERSIONS view shows on its row at once', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'desktop', token);
  await d.newProject('Stars', 3);
  await d.settle();
  await d.page.evaluate(() => document.getElementById('projectListModal')?.classList.add('hidden'));
  await d.uploadPictures(0, 'ver', [colourPng(200, 40, 40), colourPng(40, 200, 40)]);   // v1 red, v2 green
  await d.settle();
  await d.setView('overview');
  await d.page.waitForTimeout(600);

  const row = d.page.locator('#overviewScroll .overview-row').first();
  /** For every version in the row, left to right: its three stars. */
  const stars = () => row.locator('.star-btn').evaluateAll((btns) =>
    btns.map((b) => Array.from(b.querySelectorAll('.star-lvl')).map((e) => e.innerHTML)));
  const before = await stars();
  expect(before.length, 'two versions in the row, each with its stars').toBeGreaterThanOrEqual(2);
  const empty = before[0][0];
  expect(before.flat().every((h) => h === empty), 'none of them lit yet').toBe(true);
  const lit = (v: string[]) => v.filter((h) => h !== empty).length;

  say('the SECOND version gets two stars; the row is read a quarter second later — no sync can have redrawn it by then');
  await row.locator('.star-btn').nth(1).locator('.star-lvl[data-starlevel="2"]').click();
  await d.page.waitForTimeout(250);
  const after = await stars();
  say(`   the row now, left to right: ${after.map((v) => `${lit(v)} star(s)`).join(' · ')}`);
  expect(after.some((v) => lit(v) === 2), 'THE STAR WAS SET BUT THE ROW DID NOT SHOW IT').toBe(true);
  // THE STARRED VERSION COMES FIRST (Roman, same hour: "the starred versions in VERSIONS view did not reorder")
  expect(lit(after[0]), 'THE STARRED VERSION DID NOT MOVE TO THE FRONT of its row').toBe(2);
  expect(lit(after[1]), 'the other one keeps none').toBe(0);
  await d.close();
});
