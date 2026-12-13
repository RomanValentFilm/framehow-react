// A VERSION KEEPS ITS NAME — AND ITS PICTURE — WHATEVER MOVES WHILE A SAVE IS IN
// THE AIR (13 December, Roman's iPhone: four photos taken on a shot, one tagged
// to a setup while they were still going up; from then on every save was
// refused by the server with 400 and the app said "working offline").
//
// The cause: a new version was named for the payload only, and the name was
// written back after the push BY ITS PLACE IN THE ROW. A star or a tag moves a
// version to the front; a photo adds one — while the push travels. The names
// landed one place off: versions wore each other's names (and so each other's
// pictures on the server), and where the row had grown two versions wore the
// SAME name, which the server refuses for good.
//
// Here the save is held open on purpose, and inside that window
//   1. a photo is added and starred to the front,
//   2. another photo is added and starred in between,
// and the server must end up with every picture, each version still holding the
// picture it had, the stars on the photos that were starred — and no refusal.
//
//     npm run t -- -g "keeps its name"
//
// About a minute.

import { test, expect } from '@playwright/test';
import { deflateSync } from 'zlib';
import { Device, freshAccount, say } from './harness';

test.describe.configure({ timeout: 240_000 });

const API = 'http://127.0.0.1:8787';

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

type Row = { id: string; key: string | null; stars: number; place: number | null };

/** The shot's versions as the SERVER holds them: name, picture, stars. */
async function onServer(token: string, projectId: string): Promise<Row[]> {
  const tree = await (await fetch(`${API}/projects/${projectId}/sync`, { headers: { Authorization: `Bearer ${token}` } })).json() as {
    versions: Array<{ id: string; type: string; starred: number; sort_order: number | null }>;
    images: Array<{ version_id: string; r2_key: string; deleted_at?: number | null }>;
  };
  return tree.versions.filter((v) => v.type !== 'main').map((v) => ({
    id: v.id, stars: Number(v.starred) || 0, place: v.sort_order,
    key: tree.images.find((i) => i.version_id === v.id && !i.deleted_at)?.r2_key ?? null,
  }));
}
const show = (rows: Row[]) => rows.map((r) => `${r.id.slice(0, 6)}→${r.key ? r.key.split('/').pop()!.slice(0, 8) : 'NO PICTURE'}${r.stars ? ' ★' : ''}`).join(' | ');

async function untilServer(token: string, pid: string, ok: (rows: Row[]) => boolean, ms = 40_000): Promise<Row[]> {
  const t0 = Date.now();
  let rows = await onServer(token, pid);
  while (!ok(rows) && Date.now() - t0 < ms) {
    await new Promise((r) => setTimeout(r, 1000));
    rows = await onServer(token, pid);
  }
  return rows;
}

test('a version keeps its name and its picture: photos starred to the front while a save is in the air', async ({ browser }) => {
  const { token } = await freshAccount();
  const d = await Device.open(browser, 'desktop', token);
  const pid = await d.newProject('Names stay', 1);
  expect(pid).toBeTruthy();
  await d.settle();
  await d.page.evaluate(() => document.getElementById('projectListModal')?.classList.add('hidden'));

  say('two photos on shot 1, saved: the server has two versions, a picture each');
  await d.uploadPictures(0, 'ver', [colourPng(200, 40, 40), colourPng(40, 200, 40)]);
  await d.settle();
  const before = await untilServer(token, pid!, (r) => r.filter((x) => x.key).length === 2);
  say(`   server: ${show(before)}`);
  expect(before.filter((x) => x.key).length, 'two versions with a picture each before anything moves').toBe(2);
  const was = new Map(before.filter((x) => x.key).map((x) => [x.id, x.key!]));

  say('1. every save is held for 4 s. A third photo goes up; while it travels it is starred — and moves to the front');
  await d.holdAnswerFor(pid!, 4000);
  const mark = await d.mark();
  await d.uploadPicture(0, 'ver', colourPng(40, 40, 200));
  await d.page.waitForTimeout(700);                 // the save is on its way
  await d.pressStar(0, 'ver', 2);
  await d.page.waitForTimeout(300);

  say('2. …and in the same window a fourth photo, starred too: it lands between the others');
  await d.uploadPicture(0, 'ver', colourPng(200, 200, 40));
  await d.page.waitForTimeout(700);
  await d.pressStar(0, 'ver', 3);
  await d.page.waitForTimeout(6000);                // the held saves come back, the next ones go
  await d.holdNothing();

  const after = await untilServer(token, pid!, (r) => r.filter((x) => x.key).length === 4 && r.filter((x) => x.stars > 0).length === 2);
  say(`   server now: ${show(after)}`);
  for (const l of (await d.log()).filter((x) => /push|refused|wore the name|delta|sending|star:/i.test(x)).slice(0, 40)) say(`   · ${l}`);

  const refused = (await d.log()).filter((l) => !mark.includes(l) && /push FAILED/.test(l));
  expect(refused, `THE SERVER REFUSED A SAVE:\n${refused.join('\n')}`).toHaveLength(0);

  const withPicture = after.filter((x) => x.key);
  expect(withPicture.length, 'FOUR PHOTOS WERE TAKEN — THE SERVER DOES NOT HOLD FOUR VERSIONS WITH A PICTURE').toBe(4);
  expect(new Set(withPicture.map((x) => x.key)).size, 'TWO VERSIONS HOLD THE SAME PICTURE — one photo stands twice and another is gone').toBe(4);
  for (const [id, key] of was) {
    const now = after.find((x) => x.id === id);
    expect(now, `the version ${id.slice(0, 6)} is still on the server`).toBeTruthy();
    expect(now!.key, `THE VERSION ${id.slice(0, 6)} NOW HOLDS ANOTHER PICTURE than the one it had before the save`).toBe(key);
    expect(now!.stars, `the version ${id.slice(0, 6)} was never starred`).toBe(0);
  }
  const starred = after.filter((x) => x.stars > 0);
  expect(starred.length, 'two photos were starred').toBe(2);
  for (const s of starred) expect(was.has(s.id), 'A STAR SITS ON ONE OF THE OLD PHOTOS, not on the photo it was given to').toBe(false);

  say('a second device opens the project: four versions, the two starred ones in front');
  const ipad = await Device.open(browser, 'ipad', token, true);
  await ipad.openProject(pid!);
  await ipad.settle();
  const labels = await ipad.versionLabels(0, 'ver');
  say(`   the iPad's row on shot 1: ${labels.join(' · ')}`);
  expect(labels.length, 'the iPad shows four versions on shot 1').toBe(4);
  await ipad.close();
  await d.close();
});
