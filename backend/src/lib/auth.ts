import type { Context, MiddlewareHandler } from "hono";
import type { D1Database } from "@cloudflare/workers-types";
import type { AppVariables, Env } from "../types";
import { hashToken } from "./crypto";
import { jsonError } from "./response";

interface SessionRow {
  id: string;
  user_id: string;
  expires_at: number;
}

interface UserRow {
  id: string;
  name: string;
  email: string;
  profession: string | null;
  email_verified: number;
  preferences: string | null;
  storage_limit_mb?: number | null;
}

function sessionTtlMs(env: Env): number {
  const days = Number(env.SESSION_TTL_DAYS);
  return (Number.isFinite(days) && days > 0 ? days : 30) * 24 * 60 * 60 * 1000;
}

function readBearer(c: Context): string | null {
  const header = c.req.header("Authorization");
  if (!header) return null;
  const m = /^Bearer\s+(.+)$/i.exec(header);
  return m ? m[1].trim() : null;
}

/**
 * Look up the session for the request, if any. Returns null when the request
 * has no token, an unknown token, or an expired session. (Expired sessions are
 * not auto-deleted here — a scheduled task can sweep them; cheap to leave.)
 */
async function loadSession(
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
): Promise<{ user: UserRow; session: SessionRow } | null> {
  const token = readBearer(c);
  if (!token) return null;
  const tokenHash = await hashToken(token);
  const session = await c.env.DB
    .prepare("SELECT id, user_id, expires_at FROM sessions WHERE token_hash = ?")
    .bind(tokenHash)
    .first<SessionRow>();
  if (!session) return null;
  if (session.expires_at <= Date.now()) return null;
  // THE ACCOUNT'S OWN STORAGE LIMIT COMES ALONG (9 Dec). If the column is not
  // there — a server deployed before its migration ran — the user is read as
  // before, with no limit of its own: signing in can never fail over this.
  let user: UserRow | null = null;
  try {
    user = await c.env.DB
      .prepare(
        "SELECT id, name, email, profession, email_verified, preferences, storage_limit_mb FROM users WHERE id = ? AND deleted_at IS NULL",
      )
      .bind(session.user_id)
      .first<UserRow>();
  } catch {
    user = await c.env.DB
      .prepare(
        "SELECT id, name, email, profession, email_verified, preferences FROM users WHERE id = ? AND deleted_at IS NULL",
      )
      .bind(session.user_id)
      .first<UserRow>();
  }
  if (!user) return null;
  return { user, session };
}

/**
 * Middleware that requires a valid session. Sets `user` and `sessionId` in the
 * Hono context for downstream handlers.
 */
const LAST_USED_EVERY_MS = 5 * 60_000;   // Roman 23 Nov: "every 5 mins? so we do not clutter"
const _lastStamped = new Map<string, number>();

export const requireUser: MiddlewareHandler<{ Bindings: Env; Variables: AppVariables }> = async (
  c,
  next,
) => {
  const result = await loadSession(c);
  if (!result) return jsonError(c, 401, "unauthorized", "Authentication required.");
  // A SIGN-IN IN USE NEVER RUNS OUT (#523). It lasted 30 days from the day
  // you signed in, whatever you did since — so a device used every day was
  // signed out one morning without a word. Now every visit past the halfway
  // mark pushes the end another 30 days out. Written at most once a day per
  // session, so the ordinary request costs nothing extra.
  const ttl = sessionTtlMs(c.env);
  const now = Date.now();
  if (result.session.expires_at - now < ttl / 2) {
    const renew = c.env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE id = ?")
      .bind(now + ttl, result.session.id).run().then(() => undefined, () => undefined);
    try { c.executionCtx.waitUntil(renew); } catch { void renew; }
  }
  // LAST USED (23 Nov, Roman: "i'd like to see last time used… or online
  // now"). The account's own date, stamped at most once in five minutes: this
  // server's memory skips the rest, and the WHERE keeps a second server from
  // writing again. Never in the way of the request; a failure costs nothing.
  if (now - (_lastStamped.get(result.user.id) ?? 0) > LAST_USED_EVERY_MS) {
    _lastStamped.set(result.user.id, now);
    if (_lastStamped.size > 5000) _lastStamped.clear();
    const stamp = c.env.DB.prepare(
      "UPDATE users SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)",
    ).bind(now, result.user.id, now - LAST_USED_EVERY_MS).run().then(() => undefined, () => undefined);
    try { c.executionCtx.waitUntil(stamp); } catch { void stamp; }
  }
  c.set("user", {
    id: result.user.id,
    name: result.user.name,
    email: result.user.email,
    profession: result.user.profession,
    email_verified: result.user.email_verified === 1,
    preferences: result.user.preferences ?? null,   // the user's own defaults (#510)
    storage_limit_mb: result.user.storage_limit_mb ?? null,   // this account's own limit, if any (9 Dec)
  });
  c.set("sessionId", result.session.id);
  await next();
};

export { loadSession };

/**
 * Verify the given user owns the given (non-deleted) project. Returns the
 * project row on success, null on miss / not-owned / soft-deleted.
 *
 * project_members is intentionally not consulted yet — collaboration ships
 * later (see spec). When it does, extend this to also accept member rows.
 */
export async function loadOwnedProject(
  db: D1Database,
  userId: string,
  projectId: string,
): Promise<{ id: string; user_id: string; name: string; updated_at: number; last_device_id: string | null } | null> {
  return await db
    .prepare(
      `SELECT id, user_id, name, updated_at, last_device_id
         FROM projects
        WHERE id = ? AND user_id = ? AND deleted_at IS NULL
        LIMIT 1`,
    )
    .bind(projectId, userId)
    .first();
}

/**
 * WAS IT DELETED, OR IS IT SIMPLY NOT THERE? (#465)
 *
 * `loadOwnedProject` answers null for three different situations, and the app
 * cannot tell them apart:
 *
 *   1. the owner deleted it            → deleted_at is set
 *   2. it belongs to somebody else     → the row exists, another user_id
 *   3. that id never existed at all    → no row
 *
 * Only the first may ever produce "IT SEEMS YOU DELETED THIS PROJECT ALREADY".
 * Roman's condition, and it is absolute: that line must NEVER show for a
 * project that was not deleted. So the server has to say which, rather than
 * the app guessing from a 404 that means all three.
 *
 * Returns true only when THIS user owns the row AND it is soft-deleted.
 */
export async function wasDeletedByOwner(
  db: D1Database,
  userId: string,
  projectId: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT id FROM projects
        WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL
        LIMIT 1`,
    )
    .bind(projectId, userId)
    .first<{ id: string }>();
  return row !== null && row !== undefined;
}

/**
 * DELETED FOR GOOD (18 Nov, Roman's WF 7). No row is left, only the note Delete
 * now and the nightly sweep leave behind (migration 0035) — this user's own, so
 * still nobody else's. The app closes such a project without asking.
 */
export async function wasDeletedForGood(
  db: D1Database,
  userId: string,
  projectId: string,
): Promise<boolean> {
  const note = await db
    .prepare(`SELECT project_id FROM projects_gone WHERE project_id = ? AND user_id = ? LIMIT 1`)
    .bind(projectId, userId)
    .first<{ project_id: string }>();
  return note !== null && note !== undefined;
}
