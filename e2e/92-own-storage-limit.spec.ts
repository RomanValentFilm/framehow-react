// ONE ACCOUNT CAN BE GIVEN A BIGGER STORAGE LIMIT (9 December, Roman: "I want
// to be able to raise its limits from 500 higher if I want — for a particular
// account … be sure it's safe").
//
// The rule: an account has its own limit or the general one, WHICHEVER IS
// HIGHER. So it can only be raised this way, never lowered, and an account
// with no limit of its own is exactly as before. Only the admin can set it.
//
//     npm run t -- -g "own storage limit"
//
// A few seconds; no browser.

import { test, expect } from '@playwright/test';
import { freshAccount, say } from './harness';

const API = 'http://127.0.0.1:8787';
const ADMIN = 'e2e-admin';      // the local worker's admin word (package.json dev:local)
const MB = 1024 * 1024;

test('own storage limit: raises one account, never lowers it, only the admin can set it', async () => {
  const a = await freshAccount();
  const b = await freshAccount();
  const me = async (token: string) => (await (await fetch(`${API}/user/me`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { user?: { id: string }; id?: string };
  const idOf = async (token: string) => { const r = await me(token); const id = r.user?.id ?? r.id; if (!id) throw new Error(`/user/me gave no id: ${JSON.stringify(r)}`); return id; };
  const limitOf = async (token: string) => {
    const r = await (await fetch(`${API}/user/storage`, { headers: { Authorization: `Bearer ${token}` } })).json() as { storage: { limit: number } };
    return Math.round(r.storage.limit / MB);
  };
  const setLimit = (owner: string, mb: string, auth: string | null) => fetch(`${API}/analytics/storage/limit`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: new URLSearchParams({ owner, mb }).toString(),
  });

  const general = await limitOf(a.token);
  say(`the general limit of a fresh account here: ${general} MB`);
  expect(await limitOf(b.token), 'both fresh accounts start alike').toBe(general);
  const idA = await idOf(a.token);

  say('NOT the admin: a user (or nobody) cannot set a limit');
  expect((await setLimit(idA, String(general + 500), a.token)).status, 'a signed-in USER set a storage limit').toBe(401);
  expect((await setLimit(idA, String(general + 500), null)).status, 'NOBODY set a storage limit').toBe(401);
  expect(await limitOf(a.token), 'the refused tries changed nothing').toBe(general);

  say('the admin raises account A');
  const up = await setLimit(idA, String(general + 500), ADMIN);
  expect([200, 302, 303], `the admin's change was refused: ${up.status}`).toContain(up.status);
  expect(await limitOf(a.token), 'A has its bigger limit').toBe(general + 500);
  expect(await limitOf(b.token), 'B IS UNTOUCHED').toBe(general);

  say('a limit BELOW the general one never lowers the account');
  await setLimit(idA, '1', ADMIN);
  expect(await limitOf(a.token), 'A WAS MADE SMALLER THAN THE GENERAL LIMIT').toBe(general);

  say('nonsense is refused, and changes nothing');
  await setLimit(idA, String(general + 500), ADMIN);
  for (const bad of ['-5', '0', '1.5', 'lots', '999999999']) {
    expect((await setLimit(idA, bad, ADMIN)).status, `"${bad}" was taken as a limit`).toBe(400);
  }
  expect(await limitOf(a.token), 'a refused value changed the limit').toBe(general + 500);

  say('empty = back to the general limit');
  await setLimit(idA, '', ADMIN);
  expect(await limitOf(a.token), 'A is back on the general limit').toBe(general);
});
