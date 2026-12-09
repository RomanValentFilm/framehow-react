import { Hono } from "hono";
import type { Env, AppVariables } from "../types";
import { storageLimitBytes } from "../lib/storage";
import { countDeadPictures, deleteDeadPictures } from "../lib/cleaner";
import { allow, clear, ipOf, shut } from "../lib/rateLimit";

// ---------------------------------------------------------------------------
// THE STORAGE BAR (12 Oct, Roman): how much the whole of Framehow holds at
// Cloudflare, against the free 10 GB and the ceiling Roman set, with the
// estimated monthly cost. Red from 8 GB. On the front page and the storage page.
// ---------------------------------------------------------------------------
async function storageBarHtml(env: Env): Promise<string> {
  const { totalBytes, ceilingBytes, estimatedUsdPerMonth, gbText, FREE_GB, GB } = await import("../lib/totals");
  const used = await totalBytes(env.DB);
  const ceiling = ceilingBytes(env);
  const scale = Math.max(ceiling, used);
  const pctUsed = Math.min(100, (used / scale) * 100);
  const pctFree = Math.min(100, (FREE_GB * GB / scale) * 100);
  const red = used >= 8 * GB;
  const colour = red ? "#c62828" : "#4fc3f7";
  const cost = estimatedUsdPerMonth(used);
  return `
<div style="margin:16px 0 8px">
  <div style="display:flex;justify-content:space-between;font-size:13px;color:#aaa;margin-bottom:6px">
    <span>Framehow at Cloudflare: <b style="color:${red ? "#ff6b6b" : "#fff"}">${gbText(used)}</b></span>
    <span>free up to ${FREE_GB} GB · ceiling ${gbText(ceiling)} · estimated <b style="color:#fff">$${cost.toFixed(2)}</b> / month</span>
  </div>
  <div style="position:relative;height:14px;background:#1a1a1a;border:1px solid #333;border-radius:7px;overflow:hidden">
    <div style="position:absolute;left:0;top:0;bottom:0;width:${pctUsed.toFixed(2)}%;background:${colour}"></div>
    <div title="free allowance ends here" style="position:absolute;left:${pctFree.toFixed(2)}%;top:0;bottom:0;width:2px;background:#888"></div>
  </div>
  <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px">
    <div style="font-size:11px;color:#666">The mark is the end of the free 10 GB; the bar ends at the ceiling. Figures are the running total; the nightly sweep sets them to the bucket's exact count.</div>
    <form method="post" action="/analytics/recount" style="margin:0"><button class="expand-btn" style="margin:0;padding:4px 10px;font-size:12px">Recount now</button></form>
  </div>
</div>`;
}

const router = new Hono<{ Bindings: Env; Variables: AppVariables }>();

// ─── POST /track ───────────────────────────────────────────────────────────
// Receives events from the frontend. No auth required (anonymous users too).
// Body: { event, sid, device, browser, pwa, uid?, meta? }
// Country is extracted from Cloudflare's cf-ipcountry header automatically.
router.post("/track", async (c) => {
  // 600 beacons per address per hour (rate limits, 9 Nov).
  if (!await allow(c.env, "track", `ip:${ipOf(c.req)}`, c.req)) return c.json({ ok: false }, 429);
  try {
    const body = await c.req.json();
    const { event, sid, device, browser, pwa, uid, meta } = body;
    if (!event || !sid) return c.json({ ok: false }, 400);
    // ONLY WHAT A BEACON CAN HONESTLY BE (audit 9 Nov): this door is public,
    // and what comes in is shown on the admin page. Names are short words,
    // ids are short tokens, meta is small. Anything else is dropped here.
    const word = /^[A-Za-z0-9_:.\-]{1,48}$/;
    if (typeof event !== "string" || !word.test(event)) return c.json({ ok: false }, 400);
    if (typeof sid !== "string" || !/^[A-Za-z0-9_\-]{4,64}$/.test(sid)) return c.json({ ok: false }, 400);
    if (uid != null && (typeof uid !== "string" || !/^[A-Za-z0-9_\-]{1,64}$/.test(uid))) return c.json({ ok: false }, 400);
    if (device != null && (typeof device !== "string" || !word.test(device))) return c.json({ ok: false }, 400);
    if (browser != null && (typeof browser !== "string" || !word.test(browser))) return c.json({ ok: false }, 400);
    if (meta != null && JSON.stringify(meta).length > 600) return c.json({ ok: false }, 400);

    const now = Date.now();
    const country = c.req.header("cf-ipcountry") || null;
    const metaStr = meta ? JSON.stringify(meta) : null;

    // Insert event
    await c.env.DB.prepare(
      `INSERT INTO analytics_events (ts, event, uid, sid, device, browser, pwa, country, meta)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(now, event, uid || null, sid, device || null, browser || null, pwa === 2 ? 2 : pwa ? 1 : 0, country, metaStr)
      .run();

    // Upsert session
    await c.env.DB.prepare(
      `INSERT INTO analytics_sessions (sid, uid, device, browser, pwa, country, started_at, last_seen, events)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT(sid) DO UPDATE SET
         uid = COALESCE(excluded.uid, analytics_sessions.uid),
         last_seen = excluded.last_seen,
         events = analytics_sessions.events + 1`
    )
      .bind(sid, uid || null, device || null, browser || null, pwa === 2 ? 2 : pwa ? 1 : 0, country, now, now)
      .run();

    return c.json({ ok: true });
  } catch (err) {
    console.error("[analytics/track]", err);
    return c.json({ ok: false }, 500);
  }
});

// ─── GET /analytics/summary ────────────────────────────────────────────────
// Quick overview: total sessions, users, events, top events.
// Protected by ADMIN_API_TOKEN.
router.get("/analytics/summary", async (c) => {
  const token = c.req.header("Authorization")?.replace("Bearer ", "");
  if (!token || token !== c.env.ADMIN_API_TOKEN) return c.json({ error: "unauthorized" }, 401);

  const db = c.env.DB;
  const [sessions, users, events, topEvents, recentSessions] = await Promise.all([
    db.prepare("SELECT COUNT(*) as n FROM analytics_sessions").first<{ n: number }>(),
    db.prepare("SELECT COUNT(DISTINCT uid) as n FROM analytics_sessions WHERE uid IS NOT NULL").first<{ n: number }>(),
    db.prepare("SELECT COUNT(*) as n FROM analytics_events").first<{ n: number }>(),
    db
      .prepare(
        "SELECT event, COUNT(*) as n FROM analytics_events GROUP BY event ORDER BY n DESC LIMIT 20"
      )
      .all(),
    db
      .prepare(
        `SELECT s.sid, s.uid, u.name, u.email, s.device, s.browser, s.pwa, s.country,
                s.started_at, s.last_seen, s.events,
                (s.last_seen - s.started_at) as duration_ms
         FROM analytics_sessions s
         LEFT JOIN users u ON s.uid = u.id
         ORDER BY s.last_seen DESC LIMIT 50`
      )
      .all(),
  ]);

  return c.json({
    total_sessions: sessions?.n || 0,
    identified_users: users?.n || 0,
    total_events: events?.n || 0,
    top_events: topEvents.results,
    recent_sessions: recentSessions.results,
  });
});

// ─── GET /analytics/users ──────────────────────────────────────────────────
// List all identified users with their activity summary.
router.get("/analytics/users", async (c) => {
  const token = c.req.header("Authorization")?.replace("Bearer ", "");
  if (!token || token !== c.env.ADMIN_API_TOKEN) return c.json({ error: "unauthorized" }, 401);

  const result = await c.env.DB.prepare(
    `SELECT
       u.id, u.name, u.email, u.profession, u.created_at as user_created,
       COUNT(DISTINCT s.sid) as session_count,
       SUM(s.events) as total_events,
       MIN(s.started_at) as first_seen,
       MAX(s.last_seen) as last_seen,
       SUM(s.last_seen - s.started_at) as total_time_ms,
       GROUP_CONCAT(DISTINCT s.device) as devices,
       GROUP_CONCAT(DISTINCT s.country) as countries
     FROM users u
     LEFT JOIN analytics_sessions s ON s.uid = u.id
     GROUP BY u.id
     ORDER BY last_seen DESC`
  ).all();

  return c.json({ users: result.results });
});

// ─── GET /analytics/funnel ─────────────────────────────────────────────────
// How far users get: landing → app → signup → project → export
router.get("/analytics/funnel", async (c) => {
  const token = c.req.header("Authorization")?.replace("Bearer ", "");
  if (!token || token !== c.env.ADMIN_API_TOKEN) return c.json({ error: "unauthorized" }, 401);

  const db = c.env.DB;
  const steps = [
    { name: "landing_visit", label: "Visited landing page" },
    { name: "app_opened", label: "Opened app" },
    { name: "signup", label: "Created account" },
    { name: "project_created", label: "Created a project" },
    { name: "draw_used", label: "Used draw" },
    { name: "write_used", label: "Used write" },
    { name: "camera_used", label: "Used camera" },
    { name: "export_pdf", label: "Exported PDF (landscape)" },
    { name: "export_pptx", label: "Exported PPTX (landscape)" },
    { name: "export_images", label: "Exported Images (landscape)" },
    { name: "export_portrait_pdf", label: "Exported PDF (portrait)" },
    { name: "export_portrait_pptx", label: "Exported PPTX (portrait)" },
    { name: "export_portrait_images", label: "Exported Images (portrait)" },
  ];

  const counts = await Promise.all(
    steps.map(async (step) => {
      const r = await db
        .prepare("SELECT COUNT(DISTINCT sid) as n FROM analytics_events WHERE event = ?")
        .bind(step.name)
        .first<{ n: number }>();
      return { ...step, sessions: r?.n || 0 };
    })
  );

  return c.json({ funnel: counts });
});

// ─── Shared helpers ───────────────────────────────────────────────────────
// A CLICK ON A COLUMN'S TITLE SORTS BY IT (23 Nov, Roman: "can we make the data
// fields on top of each section also clickable?"). One script for every table
// on every page. A cell's value is its data-v when it has one; else a date
// (23/11/2026 15:55:41), a duration (5s, 4m, 313.0h), a number, or plain text.
// Rows behind "Show more" are sorted along and stay behind it.
const SORT_SCRIPT = `<script>
(function () {
  function val(td) {
    if (!td) return '';
    var v = td.getAttribute('data-v');
    if (v !== null) return isNaN(Number(v)) || v === '' ? v : Number(v);
    var t = (td.textContent || '').trim();
    if (t === 'no activity' || t === '-') return ''; // nothing there: sorts to the END, whichever way (Roman, 7 Dec)
    var d = t.match(/^(\\d\\d)\\/(\\d\\d)\\/(\\d{4})(?: (\\d\\d):(\\d\\d)(?::(\\d\\d))?)?$/);
    if (d) return new Date(+d[3], +d[2] - 1, +d[1], +(d[4] || 0), +(d[5] || 0), +(d[6] || 0)).getTime();
    var u = t.match(/^([\\d.]+)(s|m|h)$/);
    if (u) return parseFloat(u[1]) * (u[2] === 's' ? 1000 : u[2] === 'm' ? 60000 : 3600000);
    var n = t.match(/^-?[\\d.,]+(?=$|[ %])/);
    if (n) return parseFloat(n[0].replace(/,/g, ''));
    return t.toLowerCase();
  }
  Array.prototype.forEach.call(document.querySelectorAll('table'), function (table) {
    if (!table.tHead || !table.tHead.rows.length || !table.tBodies.length) return;
    var heads = table.tHead.rows[0].cells, at = -1, down = false;
    Array.prototype.forEach.call(heads, function (h, i) {
      if (!(h.textContent || '').trim()) return;
      h.style.cursor = 'pointer'; h.title = 'Sort';
      h.addEventListener('click', function () {
        var bodies = Array.prototype.slice.call(table.tBodies);
        var sizes = bodies.map(function (b) { return b.rows.length; });
        var rows = [];
        bodies.forEach(function (b) { Array.prototype.push.apply(rows, Array.prototype.slice.call(b.rows)); });
        if (rows.some(function (r) { return r.cells.length !== heads.length; })) return;
        var vals = rows.map(function (r) { return val(r.cells[i]); });
        var numbers = vals.every(function (v) { return typeof v === 'number' || v === ''; });
        var desc = at === i ? !down : numbers;
        var order = rows.map(function (r, n) { return n; }).sort(function (a, b) {
          var x = vals[a], y = vals[b], r;
          if ((x === '') !== (y === '')) return x === '' ? 1 : -1;
          if (numbers) r = (x === '' ? 0 : x) - (y === '' ? 0 : y);
          else r = String(x).localeCompare(String(y));
          return (desc ? -r : r) || a - b;
        });
        var k = 0;
        bodies.forEach(function (b, n) { for (var c = 0; c < sizes[n]; c++) b.appendChild(rows[order[k++]]); });
        Array.prototype.forEach.call(heads, function (o, n) {
          o.textContent = o.textContent.replace(/ [\\u25B2\\u25BC]$/, '') + (n === i ? (desc ? ' \\u25BC' : ' \\u25B2') : '');
        });
        at = i; down = desc;
      });
    });
  });
})();
</script>`;

// HOW IT IS INSTALLED (23 Nov, Roman: "we do not need the PWA, but the real
// app then"): 2 = the app from the App Store, 1 = the web app on the home
// screen, 0 = a browser.
function installBadge(pwa: number | null | undefined): string {
  return pwa === 2 ? ' <span class="pwa">APP</span>' : pwa ? ' <span class="pwa">PWA</span>' : '';
}
function fmtDuration(ms: number): string {
  if (ms < 60000) return Math.round(ms / 1000) + "s";
  if (ms < 3600000) return Math.round(ms / 60000) + "m";
  return (ms / 3600000).toFixed(1) + "h";
}
function fmtTime(ts: number): string {
  return new Date(ts).toLocaleString("en-GB", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).replace(",", "");
}
function fmtDate(ts: number): string {
  return new Date(ts).toLocaleDateString("en-GB", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" });
}
function flag(country: string | null): string {
  if (!country || country.length !== 2) return "";
  return String.fromCodePoint(...[...country.toUpperCase()].map(c => 0x1F1E6 + c.charCodeAt(0) - 65));
}
function esc(s: string | null | undefined): string {
  if (!s) return "";
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const PAGE_STYLES = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, system-ui, sans-serif; background: #0a0a0a; color: #e0e0e0; padding: 20px; max-width: 1200px; margin: 0 auto; }
  h1 { font-size: 24px; margin-bottom: 20px; color: #fff; }
  h2 { font-size: 18px; margin: 30px 0 12px; color: #ccc; border-bottom: 1px solid #333; padding-bottom: 6px; }
  a { color: #4fc3f7; text-decoration: none; }
  a:hover { text-decoration: underline; }
  .back { display: inline-block; margin-bottom: 16px; font-size: 13px; color: #888; }
  .back:hover { color: #4fc3f7; }
  .cards { display: flex; gap: 16px; flex-wrap: wrap; margin-bottom: 20px; }
  .card { background: #1a1a1a; border-radius: 12px; padding: 20px; min-width: 140px; }
  .card .num { font-size: 32px; font-weight: 700; color: #4fc3f7; }
  .card .label { font-size: 13px; color: #888; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { text-align: left; padding: 8px; color: #888; border-bottom: 1px solid #333; font-weight: 500; }
  td { padding: 8px; border-bottom: 1px solid #1a1a1a; }
  tr:hover td { background: #1a1a1a; }
  .funnel-bar { display: flex; align-items: center; gap: 8px; margin: 4px 0; }
  .funnel-track { background: #222; border-radius: 4px; height: 24px; position: relative; flex: 1; min-width: 0; }
  .funnel-fill { background: #4fc3f7; height: 100%; border-radius: 4px; min-width: 2px; }
  .funnel-label { position: absolute; left: 8px; top: 3px; font-size: 12px; color: #fff; z-index: 1; }
  .funnel-count { font-size: 12px; color: #aaa; min-width: 24px; text-align: right; }
  .signpost { display: flex; gap: 10px; flex-wrap: wrap; }
  .signpost .chip { background: #1a1a1a; border-radius: 8px; padding: 8px 14px; font-size: 14px; }
  .signpost .chip b { color: #4fc3f7; }
  .pwa { color: #81c784; font-size: 11px; }
  .tag { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 11px; background: #222; }
  .meta { color: #666; font-size: 11px; }
  .timeline { position: relative; padding-left: 24px; margin: 16px 0; }
  .timeline::before { content: ''; position: absolute; left: 8px; top: 0; bottom: 0; width: 2px; background: #333; }
  .tl-item { position: relative; margin-bottom: 12px; }
  .tl-item::before { content: ''; position: absolute; left: -20px; top: 6px; width: 10px; height: 10px; border-radius: 50%; background: #4fc3f7; }
  .tl-item .tl-time { font-size: 11px; color: #666; }
  .tl-item .tl-event { font-size: 14px; color: #e0e0e0; margin-top: 2px; }
  .tl-item .tl-meta { font-size: 11px; color: #888; margin-top: 2px; }
  .tl-item.session-start::before { background: #81c784; width: 12px; height: 12px; left: -21px; top: 5px; }
  .user-header { background: #1a1a1a; border-radius: 12px; padding: 20px; margin-bottom: 20px; }
  .user-header .name { font-size: 20px; font-weight: 700; color: #fff; }
  .user-header .detail { font-size: 13px; color: #888; margin-top: 4px; }
  .user-header .detail b { color: #ccc; }
  .session-block { background: #111; border-radius: 8px; padding: 16px; margin-bottom: 16px; }
  .session-header { font-size: 13px; color: #888; margin-bottom: 8px; display: flex; gap: 12px; flex-wrap: wrap; }
  .session-header b { color: #ccc; }
  @media (max-width: 600px) { .cards { flex-direction: column; } table { font-size: 12px; } }
`;


// ---------------------------------------------------------------------------
// THE DOOR (audit 9 Nov, HIGH). Until today the admin token travelled in the
// URL (?token=…): bookmarked, in the browser history, in every Referer, and
// one unescaped string on the page away from being read by a script. Now:
//   · the page asks for the admin password ONCE and sets an HttpOnly cookie
//     (a hash of the token, never the token itself), 30 days, this path only;
//   · scripts and tests use the Authorization: Bearer header as before;
//   · nothing is read from the query string any more.
// ---------------------------------------------------------------------------
const ADMIN_COOKIE = "fh_admin";

async function adminCookieValue(token: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`fh-admin-cookie:${token}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function cookieNamed(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}

async function isAdminRequest(c: { req: { header(n: string): string | undefined }; env: Env }): Promise<boolean> {
  const want = c.env.ADMIN_API_TOKEN;
  if (!want) return false;
  const bearer = c.req.header("Authorization")?.replace("Bearer ", "");
  if (bearer && bearer === want) return true;
  const cookie = cookieNamed(c.req.header("Cookie"), ADMIN_COOKIE);
  return !!cookie && cookie === await adminCookieValue(want);
}

function loginPage(wrong = false, says = ""): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Framehow Analytics</title>
<style>${PAGE_STYLES} form { margin-top: 40px; display: flex; gap: 8px; } input { padding: 10px 12px; border-radius: 8px; border: 1px solid #333; background: #1a1a1a; color: #fff; font-size: 15px; width: 280px; }
button { padding: 10px 16px; border-radius: 8px; border: 0; background: #4fc3f7; color: #000; font-weight: 600; font-size: 15px; cursor: pointer; }</style></head>
<body><h1>Framehow Analytics</h1>
<form method="post" action="/analytics/login" autocomplete="off"><input type="password" name="password" placeholder="admin password" autofocus><button>Sign in</button></form>
${wrong ? '<p style="color:#ef5350;margin-top:12px">Wrong password.</p>' : ''}${says ? `<p style="color:#ef5350;margin-top:12px">${says}</p>` : ''}
${SORT_SCRIPT}</body></html>`;
}

router.post("/analytics/login", async (c) => {
  const form = await c.req.parseBody();
  const given = String(form["password"] ?? "");
  const want = c.env.ADMIN_API_TOKEN;
  // FIVE WRONG TRIES, THEN FIVE MINUTES SHUT (23 Nov, Roman). The password could
  // be guessed at without end by anyone who found this address. Counted per
  // internet address, wrong tries only; the right password clears the count.
  const who = `ip:${ipOf(c.req)}`;
  if (await shut(c.env, "adminLogin", who)) {
    return c.html(loginPage(false, "Too many wrong tries. Wait five minutes."), 429);
  }
  if (!want || given !== want) {
    await allow(c.env, "adminLogin", who);
    return c.html(loginPage(true), 401);
  }
  await clear(c.env, "adminLogin", who);
  const value = await adminCookieValue(want);
  c.header("Set-Cookie", `${ADMIN_COOKIE}=${value}; Path=/analytics; HttpOnly; Secure; SameSite=Strict; Max-Age=${30 * 86400}`);
  return c.redirect("/analytics", 303);
});

router.post("/analytics/logout", (c) => {
  c.header("Set-Cookie", `${ADMIN_COOKIE}=; Path=/analytics; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
  return c.redirect("/analytics", 303);
});

router.use("/analytics", async (c, next) => {
  if (await isAdminRequest(c)) return next();
  return c.html(loginPage(), 401);
});
router.use("/analytics/*", async (c, next) => {
  if (c.req.path === "/analytics/login" || c.req.path === "/analytics/logout") return next();
  if (await isAdminRequest(c)) return next();
  if (c.req.method === "GET" && !c.req.query("format")) return c.html(loginPage(), 401);
  return c.json({ error: "unauthorized" }, 401);
});

// ─── GET /analytics — HTML Dashboard ───────────────────────────────────────
// Visual dashboard. The door is the admin middleware above: a signed-in cookie or the Bearer header.
router.get("/analytics", async (c) => {

  const db = c.env.DB;
  const [sessionsR, activeUsersR, totalUsersR, topEventsR,
    desktopSessionsR, tabletSessionsR, phoneSessionsR,
    desktopUsersR, pwaTabletUsersR, pwaPhoneUsersR, browserMobileSessionsR,
    totalProjectsR, projectBreakdownR,
    recentSessionsR, funnelSteps, recentEventsR, topUsersR] = await Promise.all([
    db.prepare("SELECT COUNT(*) as n FROM analytics_sessions").first<{ n: number }>(),
    db.prepare("SELECT COUNT(DISTINCT uid) as n FROM analytics_sessions WHERE uid IS NOT NULL").first<{ n: number }>(),
    db.prepare("SELECT COUNT(*) as n FROM users").first<{ n: number }>(),
    db.prepare("SELECT event, COUNT(*) as n FROM analytics_events GROUP BY event ORDER BY n DESC LIMIT 20").all(),
    // Device session counts
    db.prepare("SELECT COUNT(*) as n FROM analytics_sessions WHERE device = 'desktop'").first<{ n: number }>(),
    db.prepare("SELECT COUNT(*) as n FROM analytics_sessions WHERE device = 'tablet'").first<{ n: number }>(),
    db.prepare("SELECT COUNT(*) as n FROM analytics_sessions WHERE device = 'phone'").first<{ n: number }>(),
    // Unique users by device/pwa
    db.prepare("SELECT COUNT(DISTINCT uid) as n FROM analytics_sessions WHERE uid IS NOT NULL AND device = 'desktop'").first<{ n: number }>(),
    db.prepare("SELECT COUNT(DISTINCT uid) as n FROM analytics_sessions WHERE uid IS NOT NULL AND device = 'tablet' AND pwa = 2").first<{ n: number }>(),
    db.prepare("SELECT COUNT(DISTINCT uid) as n FROM analytics_sessions WHERE uid IS NOT NULL AND device = 'phone' AND pwa = 2").first<{ n: number }>(),
    // Browser mobile sessions (not PWA, phone or tablet)
    db.prepare("SELECT COUNT(*) as n FROM analytics_sessions WHERE device IN ('phone','tablet') AND pwa = 0").first<{ n: number }>(),
    // Projects
    db.prepare("SELECT COUNT(*) as n FROM projects").first<{ n: number }>(),
    db.prepare("SELECT meta FROM analytics_events WHERE event = 'signpost_choice'").all(),
    db.prepare(
      `SELECT s.sid, s.uid, u.name, u.email, s.device, s.browser, s.pwa, s.country,
              s.started_at, s.last_seen, s.events,
              (s.last_seen - s.started_at) as duration_ms
       FROM analytics_sessions s LEFT JOIN users u ON s.uid = u.id
       ORDER BY s.last_seen DESC LIMIT 50`
    ).all(),
    (async () => {
      const steps: Array<{ name: string; label: string; type?: string[]; strip?: string }> = [
        { name: "app_opened", label: "Opened app" },
        { name: "signpost_choice", label: "Chose how to start" },
        { name: "signup", label: "Created account" },
        { name: "email_confirmed", label: "Confirmed email" },
        { name: "login", label: "Signed in" },
        { name: "project_created", label: "Created project" },
        { name: "project_created", type: ["landscape"], label: "Created project: horizontal 16×9" },
        { name: "project_created", type: ["portrait"], label: "Created project: upright 9×16" },
        { name: "project_created", type: ["fitting"], label: "Created project: fitting" },
        { name: "project_opened", label: "Opened a project" },
        { name: "pdf_loaded", label: "Loaded a storyboard PDF" },
        { name: "images_loaded", label: "Loaded pictures from a folder" },
        { name: "camera_opened", label: "Opened the camera" },
        { name: "photo_taken", label: "Took a photo" },
        { name: "draw_used", label: "Used DRAW" },
        { name: "write_used", label: "Used WRITE" },
        { name: "version_added", type: ["landscape", "portrait"], strip: "ver", label: "Added a version in ANGLE" },
        { name: "version_added", type: ["landscape", "portrait"], strip: "floor", label: "Added a version in SKETCH" },
        { name: "version_added", type: ["landscape", "portrait"], strip: "refs", label: "Added a version in REFS" },
        { name: "version_added", type: ["fitting"], strip: "ver", label: "Added a version in LOOKS (fitting)" },
        { name: "version_added", type: ["fitting"], strip: "refs", label: "Added a version in REFS (fitting)" },
        { name: "star_used", label: "Used stars" },
        { name: "view_grid3x2", label: "Used the 3x2 view" },
        { name: "max_view_opened", label: "Opened the MAX view" },
        { name: "library_opened", label: "Opened the PICTS library" },
        { name: "picture_shared", label: "Shared a picture" },
        { name: "needs_used", label: "Used NEEDS" },
        { name: "notes_used", label: "Used NOTES" },
        { name: "setups_used", label: "Used SETUPS" },
        { name: "group_used", label: "Used GROUP" },
        { name: "shooting_order_used", label: "Used SORT BY / shooting order" },
        { name: "export_pdf", label: "Exported PDF (storyboard 16×9)" },
        { name: "export_pptx", label: "Exported PPTX (storyboard 16×9)" },
        { name: "export_images", label: "Exported images (storyboard 16×9)" },
        { name: "export_portrait_pdf", label: "Exported PDF (upright 9×16)" },
        { name: "export_portrait_pptx", label: "Exported PPTX (upright 9×16)" },
        { name: "export_portrait_images", label: "Exported images (upright 9×16)" },
        { name: "export_fitting_pdf", label: "Exported PDF (fitting)" },
        { name: "export_fitting_pptx", label: "Exported PPTX (fitting)" },
        { name: "export_fitting_images", label: "Exported images (fitting)" },
        { name: "restore_point_used", label: "Went back to a restore point" },
        { name: "project_deleted", label: "Deleted a project" },
        { name: "project_recovered", label: "Recovered a deleted project" },
        { name: "update_card_shown", label: "Saw an update card" },
        { name: "update_card_update", label: "Tapped UPDATE / RELOAD on it" },
        { name: "limit_reached", label: "Hit a limit (50 projects / 300 shots)" },
        { name: "storage_notice_shown", label: "Saw a storage notice" },
      ];
      // ONE question for all the lines (23 Nov): forty lines asked one by one
      // would be forty trips to the database for one page.
      const r = await db.prepare("SELECT event, COUNT(DISTINCT sid) as n FROM analytics_events GROUP BY event").all<{ event: string; n: number }>();
      const by = new Map(r.results.map((x) => [x.event, x.n]));
      // SPLIT BY KIND OF PROJECT AND BY STRIP (23 Nov, Roman: "each strip
      // separately… the project type created"): these lines are counted
      // each on its own, by what the app wrote beside the event. Strips are
      // counted by their place (first, second, third) — a user may rename them.
      const split = await Promise.all(steps.map(async (step) => {
        if (!step.type) return null;
        const marks = step.type.map(() => "?").join(",");
        const q = `SELECT COUNT(DISTINCT sid) as n FROM analytics_events
                    WHERE event = ? AND json_extract(meta, '$.type') IN (${marks})`
                  + (step.strip ? ` AND json_extract(meta, '$.strip') = ?` : ``);
        const got = await db.prepare(q).bind(step.name, ...step.type, ...(step.strip ? [step.strip] : [])).first<{ n: number }>();
        return got?.n || 0;
      }));
      return steps.map((step, i) => ({ ...step, sessions: split[i] ?? (by.get(step.name) || 0) }));
    })(),
    db.prepare("SELECT ts, event, uid, sid, device, browser, pwa, country, meta FROM analytics_events ORDER BY ts DESC LIMIT 100").all(),
    // Top users by session count
    db.prepare(
      `SELECT u.id, u.name, u.email, u.profession,
              COUNT(DISTINCT s.sid) as session_count,
              COALESCE(SUM(s.events), 0) as total_events,
              MAX(s.last_seen) as last_seen,
              GROUP_CONCAT(DISTINCT s.device) as devices
       FROM users u
       INNER JOIN analytics_sessions s ON s.uid = u.id
       GROUP BY u.id
       ORDER BY session_count DESC, total_events DESC
       LIMIT 20`
    ).all(),
  ]);

  const totalSessions = sessionsR?.n || 0;
  const activeUsers = activeUsersR?.n || 0;
  const totalUsers = totalUsersR?.n || 0;
  const desktopSessions = desktopSessionsR?.n || 0;
  const tabletSessions = tabletSessionsR?.n || 0;
  const phoneSessions = phoneSessionsR?.n || 0;
  const desktopUsers = desktopUsersR?.n || 0;
  const pwaTabletUsers = pwaTabletUsersR?.n || 0;
  const pwaPhoneUsers = pwaPhoneUsersR?.n || 0;
  const browserMobileSessions = browserMobileSessionsR?.n || 0;
  const totalProjects = totalProjectsR?.n || 0;
  // Project type breakdown from signpost choices
  const projectTypeCounts: Record<string, number> = {};
  for (const row of (projectBreakdownR.results as any[])) {
    try {
      const m = JSON.parse(row.meta);
      projectTypeCounts[m.choice] = (projectTypeCounts[m.choice] || 0) + 1;
    } catch {}
  }
  const allTopUsers = topUsersR.results as any[];
  const top10Users = allTopUsers.slice(0, 10);
  const restUsers = allTopUsers.slice(10);
  const topEvents = topEventsR.results as any[];
  const recentSessions = recentSessionsR.results as any[];
  const recentEvents = recentEventsR.results as any[];

  // Signpost choice breakdown with friendly names (reuse projectBreakdownR data)
  const signpostLabels: Record<string, string> = {
    pdf: "Load Storyboard from PDF",
    images: "Load Images from Folder",
    scratch: "16×9 Start from Scratch",
    portrait: "9×16 Portrait",
    fitting: "Fitting",
    open: "Open Project",
  };
  const signpostCounts: Record<string, number> = {};
  for (const row of (projectBreakdownR.results as any[])) {
    try {
      const m = JSON.parse(row.meta);
      const label = signpostLabels[m.choice] || m.choice;
      signpostCounts[label] = (signpostCounts[label] || 0) + 1;
    } catch {}
  }

  // Filter out heartbeat from top events and recent events
  const filteredTopEvents = topEvents.filter((e: any) => e.event !== 'heartbeat');
  const filteredRecentEvents = recentEvents.filter((e: any) => e.event !== 'heartbeat');

  const top10Events = filteredTopEvents.slice(0, 10);
  const restEvents = filteredTopEvents.slice(10);
  const top10Sessions = recentSessions.slice(0, 10);
  const restSessions = recentSessions.slice(10);
  const top10RecentEvents = filteredRecentEvents.slice(0, 10);
  const restRecentEvents = filteredRecentEvents.slice(10);

  // Funnel: max count for scaling bars
  const funnelMax = Math.max(...funnelSteps.map((s: any) => s.sessions), 1);

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Framehow Analytics</title>
<style>${PAGE_STYLES}
  .expand-btn { display: inline-block; margin: 12px 0; padding: 8px 16px; background: #1a1a1a; border: 1px solid #333; border-radius: 6px; color: #4fc3f7; font-size: 13px; cursor: pointer; text-decoration: none; }
  .expand-btn:hover { background: #222; border-color: #4fc3f7; }
  .hidden-rows { display: none; }
  .hidden-rows.show { display: table-row-group; }
  .hidden-items { display: none; }
  .hidden-items.show { display: block; }
</style></head><body>
<h1>Framehow Analytics <form method="post" action="/analytics/logout" style="display:inline;margin-left:12px"><button style="background:none;border:1px solid #333;color:#888;border-radius:6px;padding:3px 8px;font-size:12px;cursor:pointer">sign out</button></form></h1>

<div class="cards">
  <div class="card"><div class="num">${totalUsers}</div><div class="label">Registered users</div></div>
  <div class="card"><div class="num">${activeUsers}</div><div class="label">Active (tracked)</div></div>
  <div class="card"><div class="num">${totalSessions}</div><div class="label">Sessions</div></div>
  <div class="card"><div class="num">${desktopSessions}</div><div class="label">Desktop sessions</div></div>
  <div class="card"><div class="num">${tabletSessions}</div><div class="label">Tablet sessions</div></div>
  <div class="card"><div class="num">${phoneSessions}</div><div class="label">Phone sessions</div></div>
</div>

${await storageBarHtml(c.env)}

<div style="display:flex;gap:10px;flex-wrap:wrap;margin:16px 0 28px">
  <a href="/analytics/users-list" class="expand-btn" style="font-size:13px;padding:8px 14px">All registered users (${totalUsers})</a>
  <a href="/analytics/projects" class="expand-btn" style="font-size:13px;padding:8px 14px">Projects created (${totalProjects})</a>
  <a href="/analytics/device-users?device=desktop" class="expand-btn" style="font-size:13px;padding:8px 14px">Desktop (${desktopUsers} users)</a>
  <a href="/analytics/device-users?device=phone&pwa=2" class="expand-btn" style="font-size:13px;padding:8px 14px">App iPhone (${pwaPhoneUsers} users)</a>
  <a href="/analytics/device-users?device=tablet&pwa=2" class="expand-btn" style="font-size:13px;padding:8px 14px">App iPad (${pwaTabletUsers} users)</a>
  <a href="/analytics/browser-mobile" class="expand-btn" style="font-size:13px;padding:8px 14px">Browser Mobile (${browserMobileSessions})</a>
  <a href="/analytics/storage" class="expand-btn" style="font-size:13px;padding:8px 14px">Storage</a>
</div>

<h2>What people do <span style="font-size:12px;color:#666;font-weight:400">(sessions in which it happened at least once · lines added on 23 Nov 2026 count from that day)</span></h2>
${funnelSteps.map((s: any) => {
  const pct = funnelMax > 0 ? Math.max(2, (s.sessions / funnelMax) * 100) : 0;
  return `<div class="funnel-bar"><div class="funnel-track"><div class="funnel-fill" style="width:${pct}%"></div><span class="funnel-label">${s.label}</span></div><span class="funnel-count">${s.sessions}</span></div>`;
}).join("")}

<h2>Recent sessions</h2>
<table><thead><tr><th>Who</th><th>Device</th><th>Browser</th><th>Country</th><th>Duration</th><th>Events</th><th>Last seen</th></tr></thead>
<tbody>
${top10Sessions.map((s: any) => {
  const who = s.uid
    ? `<a href="/analytics/user/${s.uid}">${esc(s.name || s.email || s.uid)}</a>`
    : `<a href="/analytics/session/${s.sid}" class="meta">anonymous</a>`;
  return `<tr>
  <td>${who}${installBadge(s.pwa)}</td>
  <td>${esc(s.device) || '-'}</td>
  <td>${esc(s.browser) || '-'}</td>
  <td>${flag(s.country)} ${esc(s.country) || '-'}</td>
  <td>${fmtDuration(s.duration_ms || 0)}</td>
  <td>${s.events}</td>
  <td>${fmtTime(s.last_seen)}</td>
</tr>`;
}).join("")}
</tbody>
${restSessions.length > 0 ? `<tbody id="more-sessions" class="hidden-rows">
${restSessions.map((s: any) => {
  const who = s.uid
    ? `<a href="/analytics/user/${s.uid}">${esc(s.name || s.email || s.uid)}</a>`
    : `<a href="/analytics/session/${s.sid}" class="meta">anonymous</a>`;
  return `<tr>
  <td>${who}${installBadge(s.pwa)}</td>
  <td>${esc(s.device) || '-'}</td>
  <td>${esc(s.browser) || '-'}</td>
  <td>${flag(s.country)} ${esc(s.country) || '-'}</td>
  <td>${fmtDuration(s.duration_ms || 0)}</td>
  <td>${s.events}</td>
  <td>${fmtTime(s.last_seen)}</td>
</tr>`;
}).join("")}
</tbody>` : ''}
</table>
${restSessions.length > 0 ? `<a class="expand-btn" onclick="document.getElementById('more-sessions').classList.toggle('show');this.textContent=this.textContent.includes('more')?'Show less':'Show ${restSessions.length} more sessions &darr;'">Show ${restSessions.length} more sessions &darr;</a>` : ''}

<h2>Signpost choices</h2>
<div class="signpost">
${Object.entries(signpostCounts).map(([k, v]) => `<div class="chip"><b>${v}</b> ${esc(k)}</div>`).join("") || "<span class='meta'>No data yet</span>"}
</div>

<h2>Top users</h2>
<table><thead><tr><th>User</th><th>Sessions</th><th>Events</th><th>Devices</th><th>Last seen</th></tr></thead>
<tbody>
${top10Users.map((u: any) => `<tr>
  <td><a href="/analytics/user/${u.id}">${esc(u.name || u.email || u.id)}</a>${u.profession ? ` <span class="meta">${esc(u.profession)}</span>` : ''}</td>
  <td>${u.session_count}</td>
  <td>${u.total_events}</td>
  <td>${esc(u.devices) || '-'}</td>
  <td>${u.last_seen ? fmtTime(u.last_seen) : '-'}</td>
</tr>`).join("")}
</tbody>
${restUsers.length > 0 ? `<tbody id="more-users" class="hidden-rows">
${restUsers.map((u: any) => `<tr>
  <td><a href="/analytics/user/${u.id}">${esc(u.name || u.email || u.id)}</a>${u.profession ? ` <span class="meta">${esc(u.profession)}</span>` : ''}</td>
  <td>${u.session_count}</td>
  <td>${u.total_events}</td>
  <td>${esc(u.devices) || '-'}</td>
  <td>${u.last_seen ? fmtTime(u.last_seen) : '-'}</td>
</tr>`).join("")}
</tbody>` : ''}
</table>
${restUsers.length > 0 ? `<a class="expand-btn" onclick="document.getElementById('more-users').classList.toggle('show');this.textContent=this.textContent.includes('more')?'Show less':'Show ${restUsers.length} more users &darr;'">Show ${restUsers.length} more users &darr;</a>` : ''}

<h2>Top events</h2>
<table><thead><tr><th>Event</th><th>Count</th></tr></thead>
<tbody>
${top10Events.map((e: any) => `<tr><td>${esc(e.event)}</td><td>${e.n}</td></tr>`).join("")}
</tbody>
${restEvents.length > 0 ? `<tbody id="more-events" class="hidden-rows">
${restEvents.map((e: any) => `<tr><td>${esc(e.event)}</td><td>${e.n}</td></tr>`).join("")}
</tbody>` : ''}
</table>
${restEvents.length > 0 ? `<a class="expand-btn" onclick="document.getElementById('more-events').classList.toggle('show');this.textContent=this.textContent.includes('more')?'Show less':'Show ${restEvents.length} more events &darr;'">Show ${restEvents.length} more events &darr;</a>` : ''}

<h2>Recent events</h2>
<table><thead><tr><th>Time</th><th>Event</th><th>Device</th><th>Country</th><th>Session</th><th>Meta</th></tr></thead>
<tbody>
${top10RecentEvents.map((e: any) => `<tr>
  <td style="white-space:nowrap">${fmtTime(e.ts)}</td>
  <td>${esc(e.event)}</td>
  <td>${esc(e.device) || '-'}${installBadge(e.pwa)}</td>
  <td>${flag(e.country)} ${esc(e.country) || '-'}</td>
  <td class="meta">${esc((e.sid || '').slice(0, 8))}</td>
  <td class="meta">${esc(e.meta)}</td>
</tr>`).join("")}
</tbody>
${restRecentEvents.length > 0 ? `<tbody id="more-recent" class="hidden-rows">
${restRecentEvents.map((e: any) => `<tr>
  <td style="white-space:nowrap">${fmtTime(e.ts)}</td>
  <td>${esc(e.event)}</td>
  <td>${esc(e.device) || '-'}${installBadge(e.pwa)}</td>
  <td>${flag(e.country)} ${esc(e.country) || '-'}</td>
  <td class="meta">${esc((e.sid || '').slice(0, 8))}</td>
  <td class="meta">${esc(e.meta)}</td>
</tr>`).join("")}
</tbody>` : ''}
</table>
${restRecentEvents.length > 0 ? `<a class="expand-btn" onclick="document.getElementById('more-recent').classList.toggle('show');this.textContent=this.textContent.includes('more')?'Show less':'Show ${restRecentEvents.length} more &darr;'">Show ${restRecentEvents.length} more &darr;</a>` : ''}

${SORT_SCRIPT}</body></html>`;

  return c.html(html);
});

// ─── GET /analytics/user/:uid — User detail: profile + sessions list ──────
router.get("/analytics/user/:uid", async (c) => {

  const uid = c.req.param("uid");
  const db = c.env.DB;

  const [user, sessions] = await Promise.all([
    db.prepare("SELECT id, name, email, profession, created_at FROM users WHERE id = ?").bind(uid).first(),
    db.prepare(
      `SELECT sid, device, browser, pwa, country, started_at, last_seen, events,
              (last_seen - started_at) as duration_ms
       FROM analytics_sessions WHERE uid = ? ORDER BY started_at DESC`
    ).bind(uid).all(),
  ]);

  const u = user as any;
  const allSessions = sessions.results as any[];

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(u?.name || u?.email || uid)} — Framehow Analytics</title>
<style>${PAGE_STYLES}</style></head><body>
<a class="back" href="/analytics/users-list">&larr; All users</a>
<div class="user-header">
  <div class="name">${esc(u?.name || 'Unknown user')}</div>
  <div class="detail">${esc(u?.email || '')}</div>
  ${u?.profession ? `<div class="detail">Profession: <b>${esc(u.profession)}</b></div>` : ''}
  ${u?.created_at ? `<div class="detail">Registered: <b>${fmtDate(u.created_at)}</b></div>` : ''}
  <div class="detail">Sessions: <b>${allSessions.length}</b></div>
</div>

<h2>Sessions</h2>
<table>
<tr><th>Started</th><th>Device</th><th>Browser</th><th>Country</th><th>Duration</th><th>Events</th></tr>
${allSessions.map((s: any) => `<tr>
  <td><a href="/analytics/session/${s.sid}">${fmtTime(s.started_at)}</a></td>
  <td>${esc(s.device) || '-'}${installBadge(s.pwa)}</td>
  <td>${esc(s.browser) || '-'}</td>
  <td>${flag(s.country)} ${esc(s.country) || '-'}</td>
  <td>${fmtDuration(s.duration_ms || 0)}</td>
  <td>${s.events}</td>
</tr>`).join("")}
</table>

${SORT_SCRIPT}</body></html>`;

  return c.html(html);
});

// ─── GET /analytics/session/:sid — Anonymous session detail ───────────────
router.get("/analytics/session/:sid", async (c) => {

  const sid = c.req.param("sid");
  const db = c.env.DB;

  const [session, events] = await Promise.all([
    db.prepare("SELECT * FROM analytics_sessions WHERE sid = ?").bind(sid).first(),
    db.prepare("SELECT ts, event, device, browser, pwa, country, meta FROM analytics_events WHERE sid = ? ORDER BY ts ASC LIMIT 500").bind(sid).all(),
  ]);

  const s = session as any;
  const allEvents = events.results as any[];

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Session ${esc(sid.slice(0, 8))} — Framehow Analytics</title>
<style>${PAGE_STYLES}</style></head><body>
<a class="back" href="/analytics">&larr; Dashboard</a>
<div class="user-header">
  <div class="name">Session ${esc(sid.slice(0, 12))}...</div>
  ${s ? `<div class="detail">${esc(s.device)} / ${esc(s.browser)} ${installBadge(s.pwa)} &middot; ${flag(s.country)} ${esc(s.country)}</div>
  <div class="detail">Started: <b>${fmtTime(s.started_at)}</b> &middot; Duration: <b>${fmtDuration((s.last_seen || 0) - (s.started_at || 0))}</b> &middot; ${s.events} events</div>` : ''}
</div>

<h2>Event timeline</h2>
<div class="timeline">
${allEvents.map((e: any) => {
  let metaStr = '';
  if (e.meta) {
    try {
      const m = JSON.parse(e.meta);
      metaStr = Object.entries(m).map(([k, v]) => `${k}: ${v}`).join(', ');
    } catch { metaStr = e.meta; }
  }
  return `<div class="tl-item">
    <div class="tl-time">${fmtTime(e.ts)}</div>
    <div class="tl-event">${esc(e.event)}</div>
    ${metaStr ? `<div class="tl-meta">${esc(metaStr)}</div>` : ''}
  </div>`;
}).join('')}
</div>

${SORT_SCRIPT}</body></html>`;

  return c.html(html);
});

// ─── GET /analytics/users-list — All registered users ─────────────────────
router.get("/analytics/users-list", async (c) => {

  const db = c.env.DB;
  const result = await db.prepare(
    `SELECT
       u.id, u.name, u.email, u.profession, u.created_at as user_created,
       u.newsletter_consent_at, u.deleted_at,
       COUNT(DISTINCT s.sid) as session_count,
       COALESCE(SUM(s.events), 0) as total_events,
       MIN(s.started_at) as first_seen,
       MAX(s.last_seen) as last_seen,
       COALESCE(SUM(s.last_seen - s.started_at), 0) as total_time_ms,
       GROUP_CONCAT(DISTINCT s.device) as devices,
       GROUP_CONCAT(DISTINCT s.country) as countries
     FROM users u
     LEFT JOIN analytics_sessions s ON s.uid = u.id
     GROUP BY u.id
     ORDER BY u.created_at DESC`
  ).all();

  const users = result.results as any[];
  // Accounts on their way out (22 Sept): deleted, not yet erased.
  const closingR = await db.prepare(
    `SELECT u.id, u.name, u.email, u.deleted_at,
            (SELECT COUNT(*) FROM projects p WHERE p.user_id = u.id) AS projects
       FROM users u WHERE u.deleted_at IS NOT NULL ORDER BY u.deleted_at DESC`,
  ).all();
  const closing = closingR.results as any[];

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>All Users — Framehow Analytics</title>
<style>${PAGE_STYLES}</style></head><body>
<a class="back" href="/analytics">&larr; Dashboard</a>
<h1>All Users (${users.length})</h1>

<p>News and updates: <b>${users.filter((u: any) => u.newsletter_consent_at && !u.deleted_at).length}</b> of ${users.filter((u: any) => !u.deleted_at).length} accounts
  <a href="/analytics/news-list.csv" class="expand-btn" style="margin-left:12px">Download the list (opens in Excel or Numbers)</a></p>

<table>
<thead><tr><th>Name</th><th>Email</th><th>Profession</th><th>Registered</th><th>News</th><th>Sessions</th><th>Events</th><th>Time in app</th><th>Devices</th><th>Countries</th><th>Last seen</th></tr></thead>
<tbody>
${users.map((u: any) => `<tr>
  <td><a href="/analytics/user/${u.id}">${esc(u.name) || '<span class="meta">—</span>'}</a></td>
  <td>${esc(u.email)}</td>
  <td>${esc(u.profession) || '-'}</td>
  <td style="white-space:nowrap">${u.user_created ? fmtDate(u.user_created) : '-'}</td>
  <td style="white-space:nowrap">${u.newsletter_consent_at ? fmtDate(u.newsletter_consent_at) : ''}</td>
  <td>${u.session_count}</td>
  <td>${u.total_events}</td>
  <td>${fmtDuration(u.total_time_ms || 0)}</td>
  <td>${esc(u.devices) || '-'}</td>
  <td>${(u.countries || '').split(',').filter(Boolean).map((cc: string) => flag(cc.trim())).join(' ') || '-'}</td>
  <td style="white-space:nowrap">${u.last_seen ? fmtTime(u.last_seen) : '<span class="meta">no activity</span>'}</td>
</tr>`).join("")}
</tbody></table>
<p style="margin-top:16px"><a href="/analytics/deleted-users" class="expand-btn">Deleted accounts (${closing.length})</a></p>

${SORT_SCRIPT}</body></html>`;

  return c.html(html);
});

// WHO TICKED "Send me news and updates about Framehow." (23 Nov, Roman: "we
// should have a list of people then with emails… adresses and names, so i can
// call them by name… i download it as what? an excel file?"). A file Excel
// and Numbers open, made from the database at the moment of the click — so it
// is always the list of today. Accounts on their way out are not on it.
router.get("/analytics/news-list.csv", async (c) => {
  const r = await c.env.DB.prepare(
    `SELECT name, email, newsletter_consent_at FROM users
      WHERE newsletter_consent_at IS NOT NULL AND deleted_at IS NULL
      ORDER BY newsletter_consent_at DESC`,
  ).all<{ name: string | null; email: string; newsletter_consent_at: number }>();
  // A cell is quoted; one that begins like a formula gets a ' in front, so a
  // name typed as "=…" is never run by the spreadsheet.
  const cell = (v: string) => {
    const t = /^[=+\-@]/.test(v) ? `'${v}` : v;
    return `"${t.replace(/"/g, '""')}"`;
  };
  const lines = ["Name,Email,Ticked on"];
  for (const u of r.results) {
    lines.push([cell(u.name || ""), cell(u.email), cell(new Date(u.newsletter_consent_at).toISOString().slice(0, 10))].join(","));
  }
  const day = new Date().toISOString().slice(0, 10);
  return new Response("﻿" + lines.join("\r\n") + "\r\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="framehow-news-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
});

// THE "NEW PASSWORD" BUTTON IS GONE (A13, 9 Nov). It existed because the beta
// could not send mail; the forgot-password mail works now, and an admin who
// can set anyone's password can take over anyone's account. There is one way
// to a new password: the person's own "Forgot password".

// ─── GET /analytics/deleted-users — accounts on their way out, with Restore ──
router.get("/analytics/deleted-users", async (c) => {

  const rows = await c.env.DB.prepare(
    `SELECT u.id, u.name, u.email, u.deleted_at,
            (SELECT COUNT(*) FROM projects p WHERE p.user_id = u.id) AS projects
       FROM users u WHERE u.deleted_at IS NOT NULL ORDER BY u.deleted_at DESC`,
  ).all();
  const closing = rows.results as any[];
  const WEEK = 7 * 24 * 60 * 60 * 1000;

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Deleted accounts — Framehow Analytics</title><style>${PAGE_STYLES}</style></head><body>
<a class="back" href="/analytics/users-list">&larr; All users</a>
<h1>Deleted accounts (${closing.length})</h1>
<p class="meta">Kept for seven days, then the nightly sweep erases the account, its projects, its pictures and its visit history. Nothing can be brought back after that.</p>
<table><thead><tr><th>Account</th><th>Deleted</th><th>Erased on</th><th>Days left</th><th>Projects held</th><th></th></tr></thead>
<tbody>${closing.map((u: any) => {
  const left = Math.ceil((u.deleted_at + WEEK - Date.now()) / (24 * 60 * 60 * 1000));
  return `<tr>
  <td>${esc(u.name || u.email)}<div class="meta">${esc(u.email)}</div></td>
  <td>${fmtTime(u.deleted_at)}</td>
  <td>${fmtDate(u.deleted_at + WEEK)}</td>
  <td style="color:${left <= 1 ? '#ff6b6b' : '#ccc'}">${left > 0 ? left : 'due'}</td>
  <td>${u.projects}</td>
  <td><form method="post" action="/analytics/restore-account" onsubmit="return confirm('Bring back the account of ${esc(u.name || u.email).replace(/'/g, "")} with all its projects?')">
    <input type="hidden" name="user" value="${esc(u.id)}">
    <button class="expand-btn" style="margin:0">Restore</button></form></td>
</tr>`;
}).join('') || '<tr><td colspan="6" class="meta">None — nobody has deleted their account.</td></tr>'}</tbody></table>
${SORT_SCRIPT}</body></html>`;
  return c.html(html);
});

// ─── GET /analytics/projects — Projects breakdown ─────────────────────────
router.get("/analytics/projects", async (c) => {

  const db = c.env.DB;
  const [totalR, projectsR, signpostR] = await Promise.all([
    db.prepare("SELECT COUNT(*) as n FROM projects").first<{ n: number }>(),
    db.prepare(
      `SELECT p.id, p.name, p.orientation, p.created_at, u.name as user_name, u.email as user_email
       FROM projects p LEFT JOIN users u ON p.user_id = u.id
       ORDER BY p.created_at DESC`
    ).all(),
    db.prepare("SELECT meta FROM analytics_events WHERE event = 'signpost_choice'").all(),
  ]);

  const total = totalR?.n || 0;
  const projects = projectsR.results as any[];

  // Count by orientation
  const orientCounts: Record<string, number> = {};
  for (const p of projects) {
    const o = p.orientation || 'landscape';
    orientCounts[o] = (orientCounts[o] || 0) + 1;
  }

  // Count signpost choices
  const signpostLabels: Record<string, string> = {
    pdf: "From PDF", images: "From Images", scratch: "16×9 from Scratch",
    portrait: "9×16 Portrait", fitting: "Fitting", open: "Opened existing",
  };
  const choiceCounts: Record<string, number> = {};
  for (const row of signpostR.results as any[]) {
    try {
      const m = JSON.parse(row.meta);
      const label = signpostLabels[m.choice] || m.choice;
      choiceCounts[label] = (choiceCounts[label] || 0) + 1;
    } catch {}
  }

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Projects — Framehow Analytics</title>
<style>${PAGE_STYLES}</style></head><body>
<a class="back" href="/analytics">&larr; Dashboard</a>
<h1>Projects (${total})</h1>

<div class="cards">
  ${Object.entries(orientCounts).map(([k, v]) => `<div class="card"><div class="num">${v}</div><div class="label">${esc(k)}</div></div>`).join('')}
</div>

<h2>How projects were started</h2>
<div class="signpost" style="margin-bottom:24px">
${Object.entries(choiceCounts).map(([k, v]) => `<div class="chip"><b>${v}</b> ${esc(k)}</div>`).join("") || "<span class='meta'>No data yet</span>"}
</div>

<h2>All projects</h2>
<table>
<tr><th>Name</th><th>Orientation</th><th>Owner</th><th>Created</th></tr>
${projects.map((p: any) => `<tr>
  <td>${esc(p.name) || '<span class="meta">untitled</span>'}</td>
  <td>${esc(p.orientation) || 'landscape'}</td>
  <td>${esc(p.user_name || p.user_email || '-')}</td>
  <td style="white-space:nowrap">${p.created_at ? fmtTime(p.created_at) : '-'}</td>
</tr>`).join("")}
</table>

${SORT_SCRIPT}</body></html>`;

  return c.html(html);
});

// ─── GET /analytics/device-users — Users filtered by device + pwa ──────────
router.get("/analytics/device-users", async (c) => {

  // Only the three known words go into the question (it is put together as
  // text): anything else asked for is "desktop".
  const asked = c.req.query("device") || "desktop";
  const device = ["desktop", "tablet", "phone"].includes(asked) ? asked : "desktop";
  const pwaFilter = c.req.query("pwa");
  const db = c.env.DB;

  let label = device.charAt(0).toUpperCase() + device.slice(1);
  let whereClause = `s.device = '${device}'`;
  if (pwaFilter === "2") {
    whereClause += " AND s.pwa = 2";
    label = device === "phone" ? "App iPhone" : device === "tablet" ? "App iPad" : `App ${label}`;
  } else if (pwaFilter === "1") {
    whereClause += " AND s.pwa = 1";
    label = `PWA ${label}`;
  } else if (pwaFilter === "0") {
    whereClause += " AND s.pwa = 0";
    label = `Browser ${label}`;
  }

  const result = await db.prepare(
    `SELECT DISTINCT u.id, u.name, u.email, u.profession, u.created_at,
            COUNT(DISTINCT s.sid) as session_count,
            COALESCE(SUM(s.events), 0) as total_events,
            MAX(s.last_seen) as last_seen,
            GROUP_CONCAT(DISTINCT s.browser) as browsers,
            GROUP_CONCAT(DISTINCT s.country) as countries
     FROM users u
     INNER JOIN analytics_sessions s ON s.uid = u.id
     WHERE ${whereClause}
     GROUP BY u.id
     ORDER BY session_count DESC`
  ).all();

  const users = result.results as any[];
  const emails = users.filter((u: any) => u.email).map((u: any) => u.email);

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${label} Users — Framehow Analytics</title>
<style>${PAGE_STYLES}</style></head><body>
<a class="back" href="/analytics">&larr; Dashboard</a>
<h1>${label} Users (${users.length}) ${emails.length > 0
  ? `<a href="#" onclick="navigator.clipboard.writeText('${emails.join(',')}');this.textContent='Copied!';setTimeout(()=>this.textContent='Copy all emails',1500);return false" style="font-size:13px;font-weight:400;margin-left:12px">Copy all emails</a>`
  : ''}</h1>

<table>
<tr><th>Name</th><th>Email</th><th>Profession</th><th>Sessions</th><th>Events</th><th>Browsers</th><th>Countries</th><th>Last seen</th></tr>
${users.map((u: any) => `<tr>
  <td><a href="/analytics/user/${u.id}">${esc(u.name) || '<span class="meta">—</span>'}</a></td>
  <td>${esc(u.email)}</td>
  <td>${esc(u.profession) || '-'}</td>
  <td>${u.session_count}</td>
  <td>${u.total_events}</td>
  <td>${esc(u.browsers) || '-'}</td>
  <td>${(u.countries || '').split(',').filter(Boolean).map((cc: string) => flag(cc.trim())).join(' ') || '-'}</td>
  <td style="white-space:nowrap">${u.last_seen ? fmtTime(u.last_seen) : '-'}</td>
</tr>`).join("")}
</table>

${SORT_SCRIPT}</body></html>`;

  return c.html(html);
});

// ─── GET /analytics/browser-mobile — Mobile browser users (not PWA) ───────
router.get("/analytics/browser-mobile", async (c) => {

  const db = c.env.DB;
  const [sessionsR, usersR] = await Promise.all([
    db.prepare(
      `SELECT s.sid, s.uid, u.name, u.email, s.device, s.browser, s.pwa, s.country,
              s.started_at, s.last_seen, s.events,
              (s.last_seen - s.started_at) as duration_ms
       FROM analytics_sessions s LEFT JOIN users u ON s.uid = u.id
       WHERE s.device IN ('phone','tablet') AND s.pwa = 0
       ORDER BY s.last_seen DESC LIMIT 100`
    ).all(),
    db.prepare(
      `SELECT DISTINCT u.id, u.name, u.email, u.profession, s.device, s.browser, s.country
       FROM users u
       INNER JOIN analytics_sessions s ON s.uid = u.id
       WHERE s.device IN ('phone','tablet') AND s.pwa = 0
       AND u.id NOT IN (
         SELECT DISTINCT uid FROM analytics_sessions
         WHERE device IN ('phone','tablet') AND pwa = 1 AND uid IS NOT NULL
       )
       ORDER BY u.name`
    ).all(),
  ]);

  const sessions = sessionsR.results as any[];
  const browserOnlyUsers = usersR.results as any[];
  const emails = browserOnlyUsers.filter((u: any) => u.email).map((u: any) => u.email);

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Browser Mobile — Framehow Analytics</title>
<style>${PAGE_STYLES}</style></head><body>
<a class="back" href="/analytics">&larr; Dashboard</a>
<h1>Browser Mobile (not PWA)</h1>
<p style="color:#888;font-size:13px;margin-bottom:20px">Users on phone or tablet who use the browser instead of the installed PWA. These users could benefit from adding the app to their home screen.</p>

<h2>Browser-only users (${browserOnlyUsers.length}) ${emails.length > 0
  ? `<a href="#" onclick="navigator.clipboard.writeText('${emails.join(',')}');this.textContent='Copied!';setTimeout(()=>this.textContent='Copy all emails',1500);return false" style="font-size:13px;font-weight:400;margin-left:12px">Copy all emails</a>`
  : ''}</h2>
<table>
<tr><th>Name</th><th>Email</th><th>Profession</th><th>Device</th><th>Browser</th><th>Country</th></tr>
${browserOnlyUsers.map((u: any) => `<tr>
  <td><a href="/analytics/user/${u.id}">${esc(u.name) || '<span class="meta">—</span>'}</a></td>
  <td>${esc(u.email)}</td>
  <td>${esc(u.profession) || '-'}</td>
  <td>${esc(u.device)}</td>
  <td>${esc(u.browser)}</td>
  <td>${flag(u.country)} ${esc(u.country) || '-'}</td>
</tr>`).join("")}
</table>

<h2>Recent browser mobile sessions</h2>
<table>
<tr><th>Who</th><th>Device</th><th>Browser</th><th>Country</th><th>Duration</th><th>Events</th><th>Last seen</th></tr>
${sessions.map((s: any) => {
  const who = s.uid
    ? `<a href="/analytics/user/${s.uid}">${esc(s.name || s.email || s.uid)}</a>`
    : `<a href="/analytics/session/${s.sid}" class="meta">anonymous</a>`;
  return `<tr>
  <td>${who}</td>
  <td>${esc(s.device) || '-'}</td>
  <td>${esc(s.browser) || '-'}</td>
  <td>${flag(s.country)} ${esc(s.country) || '-'}</td>
  <td>${fmtDuration(s.duration_ms || 0)}</td>
  <td>${s.events}</td>
  <td>${fmtTime(s.last_seen)}</td>
</tr>`;
}).join("")}
</table>

${SORT_SCRIPT}</body></html>`;

  return c.html(html);
});

// ---------------------------------------------------------------------------
// STORAGE (#533) — per account, totals, and what sits in the bucket that no
// project row names. Read-only: this page deletes nothing.
// ---------------------------------------------------------------------------
router.get("/analytics/storage", async (c) => {
  // THE FIGURES AS NUMBERS (12 Oct), for the simulator: the running total,
  // the ceiling, the estimated cost — what the bar on the page is drawn from.
  if (c.req.query("format") === "json") {
    const { totalBytes, ceilingBytes, estimatedUsdPerMonth, alertStep } = await import("../lib/totals");
    const total = await totalBytes(c.env.DB);
    return c.json({ total, ceiling: ceilingBytes(c.env), estimatedUsd: estimatedUsdPerMonth(total), step: alertStep(total) });
  }

  const db = c.env.DB;
  const limit = storageLimitBytes(c.env);
  const mb = (b: number) => (b / 1048576).toFixed(b < 10 * 1048576 ? 1 : 0);
  const fmtDay = (ts: number) => new Date(ts).toISOString().slice(0, 10);

  const [perUserR, liveR, deletedR, unknownR] = await Promise.all([
    db.prepare(
      `SELECT u.id, u.storage_limit_mb, u.email, u.name, u.last_used_at,
              (SELECT MAX(a.last_seen) FROM analytics_sessions a WHERE a.uid = u.id) AS stat_seen,
              COALESCE((SELECT t.bytes FROM storage_totals t WHERE t.scope = 'user:' || u.id), 0) AS total_bytes,
              COUNT(DISTINCT CASE WHEN p.deleted_at IS NULL THEN p.id END) AS live_projects,
              COUNT(DISTINCT CASE WHEN p.deleted_at IS NOT NULL THEN p.id END) AS deleted_projects,
              COUNT(CASE WHEN p.deleted_at IS NULL THEN i.id END) AS pictures,
              COALESCE(SUM(CASE WHEN p.deleted_at IS NULL THEN i.size_bytes END), 0) AS live_bytes,
              COALESCE(SUM(CASE WHEN p.deleted_at IS NOT NULL THEN i.size_bytes END), 0) AS deleted_bytes,
              SUM(CASE WHEN p.deleted_at IS NULL AND i.id IS NOT NULL AND i.size_bytes IS NULL THEN 1 ELSE 0 END) AS unknown_size
         FROM users u
         LEFT JOIN projects p ON p.user_id = u.id
         LEFT JOIN strips s ON s.project_id = p.id
         LEFT JOIN frames f ON f.strip_id = s.id
         LEFT JOIN versions v ON v.frame_id = f.id
         LEFT JOIN images i ON i.version_id = v.id
        GROUP BY u.id ORDER BY live_bytes DESC`,
    ).all<{ id: string; storage_limit_mb: number | null; email: string; name: string | null; last_used_at: number | null; stat_seen: number | null; total_bytes: number; live_projects: number; deleted_projects: number; pictures: number; live_bytes: number; deleted_bytes: number; unknown_size: number }>(),
    db.prepare(
      `SELECT COUNT(DISTINCT p.id) AS projects, COUNT(i.id) AS pictures, COALESCE(SUM(i.size_bytes), 0) AS bytes
         FROM projects p
         LEFT JOIN strips s ON s.project_id = p.id LEFT JOIN frames f ON f.strip_id = s.id
         LEFT JOIN versions v ON v.frame_id = f.id LEFT JOIN images i ON i.version_id = v.id
        WHERE p.deleted_at IS NULL`,
    ).first<{ projects: number; pictures: number; bytes: number }>(),
    db.prepare(
      `SELECT COUNT(DISTINCT p.id) AS projects, COUNT(i.id) AS pictures, COALESCE(SUM(i.size_bytes), 0) AS bytes,
              MIN(p.deleted_at) AS oldest, MAX(p.deleted_at) AS newest
         FROM projects p
         LEFT JOIN strips s ON s.project_id = p.id LEFT JOIN frames f ON f.strip_id = s.id
         LEFT JOIN versions v ON v.frame_id = f.id LEFT JOIN images i ON i.version_id = v.id
        WHERE p.deleted_at IS NOT NULL`,
    ).first<{ projects: number; pictures: number; bytes: number; oldest: number | null; newest: number | null }>(),
    db.prepare(`SELECT COUNT(*) AS n FROM images WHERE size_bytes IS NULL`).first<{ n: number }>(),
  ]);

  // THE BUCKET ITSELF: every file with its size, against every key a project
  // row names. Files named by nothing are what the cleaner would remove —
  // restore points are not checked here (the cleaner checks them), so this is
  // an upper bound.
  let bucketObjects = 0, bucketBytes = 0, unnamedObjects = 0, unnamedBytes = 0, namedBytes = 0;
  let bucketNote = "";
  if (c.env.IMAGES_BUCKET) {
    const named = new Set<string>();
    const keysR = await db.prepare(`SELECT DISTINCT r2_key FROM images`).all<{ r2_key: string }>();
    for (const r of keysR.results) named.add(r.r2_key);
    let cursor: string | undefined;
    let pages = 0;
    do {
      const listed = await c.env.IMAGES_BUCKET.list({ limit: 1000, cursor });
      for (const o of listed.objects) {
        bucketObjects++; bucketBytes += o.size;
        if (named.has(o.key)) namedBytes += o.size; else { unnamedObjects++; unnamedBytes += o.size; }
      }
      cursor = listed.truncated ? listed.cursor : undefined;
      pages++;
    } while (cursor && pages < 50);
    if (cursor) bucketNote = " (stopped after 50,000 files — the rest not counted)";
  } else {
    bucketNote = " (no bucket bound)";
  }

  const sweepDay = deletedR?.oldest ? fmtDay(deletedR.oldest + 7 * 24 * 60 * 60 * 1000) : "—";
  // LAST SEEN = the server's own date (since 23 Nov), and before that what the
  // statistics know — one word on every page (Roman: "last used, or last seen?").
  const seenOf = (u: { last_used_at: number | null; stat_seen: number | null }) => Math.max(u.last_used_at ?? 0, u.stat_seen ?? 0);
  perUserR.results.sort((x, y) => seenOf(y) - seenOf(x));
  const rows = perUserR.results.map((u) => {
    // THE ACCOUNT'S REAL SIZE (9 Dec, Roman: "we need to see how big an account is, all
    // picts together"): total_bytes is the figure the app shows the user and the one
    // the limit is checked against — every file of the account, previews included.
    // "Of limit" is counted from it (it was counted from the pictures in live projects).
    // THIS ACCOUNT'S LIMIT (9 Dec): its own, if it was given one and that is higher
    // than the general one — the same rule the server uses (storageLimitBytes).
    const own = Number(u.storage_limit_mb) > 0 ? Number(u.storage_limit_mb) * 1048576 : 0;
    const itsLimit = Math.max(limit, own);
    const pct = itsLimit > 0 ? Math.round((u.total_bytes / itsLimit) * 100) : 0;
    const color = pct >= 80 ? "#ff6b6b" : "#ccc";
    // data-v = what a click on the column's title sorts by (23 Nov).
    return `<tr>
      <td data-v="${esc((u.name || u.email).toLowerCase())}">${esc(u.name || u.email)}<div class="meta">${esc(u.email)}</div></td>
      <td class="last-used" data-v="${seenOf(u)}">never</td>
      <td data-v="${u.live_projects}">${u.live_projects}${u.deleted_projects ? ` <span class="meta">+${u.deleted_projects} deleted</span>` : ""}</td>
      <td data-v="${u.pictures}">${u.pictures}${u.unknown_size ? ` <span class="meta">(${u.unknown_size} size unknown)</span>` : ""}</td>
      <td data-v="${u.total_bytes}" style="color:${color}"><b>${mb(u.total_bytes)} MB</b></td>
      <td data-v="${u.total_bytes}" style="color:${color}">${pct} %</td>
      <td data-v="${Math.round(itsLimit / 1048576)}" style="white-space:nowrap">
        <form method="post" action="/analytics/storage/limit" style="display:inline" onsubmit="return confirm('Set the storage limit of ${esc(u.name || u.email).replace(/'/g, "")} to ' + (this.mb.value ? this.mb.value + ' MB' : 'the general limit') + '?')">
          <input type="hidden" name="owner" value="${esc(u.id)}">
          <input name="mb" type="number" min="1" max="100000" step="1" value="${own ? Math.round(own / 1048576) : ""}" placeholder="general: ${mb(limit)}" title="Empty = the general limit" style="width:118px;background:#111;color:#ddd;border:1px solid #444;border-radius:4px;padding:2px 4px"> MB
          <button class="expand-btn" style="margin:0 0 0 4px">Save</button>
        </form>${own && own < limit ? ` <span class="meta">(general ${mb(limit)} is higher)</span>` : ""}
      </td>
      <td data-v="${u.live_bytes}" class="meta">${mb(u.live_bytes)} MB</td>
      <td data-v="${u.deleted_bytes}" class="meta">${u.deleted_bytes ? `${mb(u.deleted_bytes)} MB` : ""}</td>
    </tr>`;
  }).join("");

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Framehow Storage</title><style>${PAGE_STYLES}</style></head><body>
<p><a href="/analytics" style="color:#4fc3f7">← Analytics</a></p>
<h1>Storage</h1>
${await storageBarHtml(c.env)}
<p class="meta">General limit per account: ${mb(limit)} MB. In the column <b>Limit</b> one account can be given a bigger one: type the megabytes and press Save; empty = the general limit. An account has its own limit or the general one, whichever is higher — it can only be raised this way. <b>Account total</b> is everything the account holds on the server (pictures, previews, files no project names yet) — the figure the user sees in the app and the one the limit uses. Sizes are what the server has recorded; pictures uploaded before sizes were kept count as 0 until they are re-sent or measured.</p>

<div class="cards">
  <div class="card"><div class="num">${mb(liveR?.bytes ?? 0)} MB</div><div class="label">Live projects (${liveR?.projects ?? 0} projects, ${liveR?.pictures ?? 0} pictures)</div></div>
  <div class="card"><div class="num">${mb(deletedR?.bytes ?? 0)} MB</div><div class="label">Deleted, recoverable (${deletedR?.projects ?? 0} projects, ${deletedR?.pictures ?? 0} pictures) · first sweep ${sweepDay}</div></div>
  <div class="card"><div class="num">${mb(bucketBytes)} MB</div><div class="label">In the bucket: ${bucketObjects} files${bucketNote}</div></div>
  <div class="card"><div class="num">${mb(unnamedBytes)} MB</div><div class="label">Named by no project row: ${unnamedObjects} files — what the cleaner would look at (restore points not yet checked)</div></div>
  <div class="card"><div class="num">${unknownR?.n ?? 0}</div><div class="label">Picture rows without a size</div></div>
</div>

<h2>Per account</h2>
<table id="perAccount"><thead><tr><th>Account</th><th>Last seen</th><th>Projects</th><th>Pictures</th><th>Account total</th><th>Of limit</th><th>Limit</th><th>of it: pictures in projects</th><th>In deleted</th></tr></thead>
<tbody>${rows}</tbody></table>
<script>
// LAST SEEN in this browser's own time (23 Nov, Roman). "online now" = the account talked to the server in
// the last six minutes (the date is stamped every five).
(function () {
  var table = document.getElementById('perAccount'); if (!table) return;
  var body = table.tBodies[0], now = Date.now();
  var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function dayStart(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }
  Array.prototype.forEach.call(body.querySelectorAll('td.last-used'), function (td) {
    var ts = Number(td.getAttribute('data-v')); if (!ts) { td.className += ' meta'; return; }
    var d = new Date(ts), clock = two(d.getHours()) + ':' + two(d.getMinutes());
    var days = Math.round((dayStart(new Date(now)) - dayStart(d)) / 86400000);
    if (now - ts < 360000) { td.textContent = 'online now'; td.style.color = '#6fdc8c'; }
    else if (days === 0) td.textContent = 'today ' + clock;
    else if (days === 1) td.textContent = 'yesterday ' + clock;
    else td.textContent = d.getDate() + ' ' + months[d.getMonth()] + (d.getFullYear() !== new Date(now).getFullYear() ? ' ' + d.getFullYear() : '');
  });
})();
</script>
<p class="meta">Named files in the bucket: ${mb(namedBytes)} MB.</p>
<p><a href="/analytics/dead-pictures" class="expand-btn">Dead pictures — the cleaner's count (checks restore points and age; deletes nothing)</a></p>
${SORT_SCRIPT}</body></html>`;
  return c.html(html);
});

// Bring back an account deleted less than seven days ago, with its projects
// (22 Sept). After the sweep has erased it there is nothing to bring back.
// ONE ACCOUNT'S OWN STORAGE LIMIT (9 Dec, Roman). Behind the admin door like every
// /analytics/* address. Megabytes, a whole number; empty = no limit of its own.
// It can only raise: the server takes this or the general limit, whichever is higher.
router.post("/analytics/storage/limit", async (c) => {
  const form = await c.req.parseBody();
  const owner = String(form["owner"] ?? "").trim();
  const raw = String(form["mb"] ?? "").trim();
  if (!owner) return c.json({ error: "owner_required" }, 400);
  let mbValue: number | null = null;
  if (raw !== "") {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 100000) return c.json({ error: "bad_limit", message: "a whole number of megabytes, 1 to 100000 — or empty" }, 400);
    mbValue = n;
  }
  const done = await c.env.DB.prepare("UPDATE users SET storage_limit_mb = ? WHERE id = ?").bind(mbValue, owner).run();
  console.log(`[analytics] storage limit of ${owner} set to ${mbValue === null ? "the general limit" : mbValue + " MB"} (${done.meta?.changes ?? 0} row)`);
  return c.redirect(`/analytics/storage`, 303);
});

// RECOUNT NOW (12 Oct): what the nightly sweep does to the figures, on
// demand — the bucket is listed and the running totals set to the truth.
router.post("/analytics/recount", async (c) => {
  if (!c.env.IMAGES_BUCKET) return c.json({ error: "no bucket" }, 500);
  const { recalibrate } = await import("../lib/totals");
  const t = await recalibrate(c.env.DB, c.env.IMAGES_BUCKET);
  console.log(`[analytics] recount: ${t.files} files, ${t.bytes} bytes`);
  return c.redirect(`/analytics/storage`);
});

router.post("/analytics/restore-account", async (c) => {
  const form = await c.req.parseBody();
  const userId = String(form["user"] ?? "").trim();
  if (!userId) return c.json({ error: "user_required" }, 400);

  const row = await c.env.DB.prepare(`SELECT id, deleted_at FROM users WHERE id = ?`).bind(userId).first<{ id: string; deleted_at: number | null }>();
  if (!row) return c.html(`<p>That account no longer exists — it has been erased. <a href="/analytics/users-list">Back</a></p>`);

  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE users SET deleted_at = NULL, updated_at = ? WHERE id = ?`).bind(now, userId),
    // Only the projects that went with the account deletion, which all carry
    // that same moment — a project the person had deleted earlier stays deleted.
    c.env.DB.prepare(`UPDATE projects SET deleted_at = NULL, updated_at = ? WHERE user_id = ? AND deleted_at = ?`).bind(now, userId, row.deleted_at),
  ]);
  console.log(`[analytics] account ${userId} brought back`);
  return c.html(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Restored</title><style>${PAGE_STYLES}</style></head><body>
<p><a href="/analytics/users-list">← All users</a></p>
<h1>The account is back</h1>
<p class="meta">They can sign in again, and the projects deleted with the account are back in their list.</p>
${SORT_SCRIPT}</body></html>`);
});

// ---------------------------------------------------------------------------
// DEAD PICTURES — the cleaner in COUNTING MODE (22 Sept). Deletes nothing.
// ---------------------------------------------------------------------------
router.get("/analytics/dead-pictures", async (c) => {
  if (!c.env.IMAGES_BUCKET) return c.html("<p>No bucket bound.</p>");
  const mb = (b: number) => (b / 1048576).toFixed(b < 10 * 1048576 ? 1 : 0);

  // The simulator may move the clock forward (FH_E2E only), so a file it
  // uploaded a second ago can be judged as if a day had passed.
  const clock = c.env.FH_E2E === "1" && c.req.query("now") ? Number(c.req.query("now")) : Date.now();
  const count = await countDeadPictures(c.env.DB, c.env.IMAGES_BUCKET, Number.isFinite(clock) ? clock : Date.now());
  if (c.req.query("format") === "json") return c.json(count);

  const owners = await c.env.DB.prepare(`SELECT id, email, name FROM users`).all<{ id: string; email: string; name: string | null }>();
  const who = new Map(owners.results.map((u) => [u.id, u.name || u.email]));

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Framehow — Dead pictures</title><style>${PAGE_STYLES}</style></head><body>
<p><a href="/analytics/storage" style="color:#4fc3f7">← Storage</a></p>
<h1>Dead pictures <span style="font-size:13px;color:#888;font-weight:400">counting only — nothing is deleted on this page</span></h1>
<p class="meta">A picture file is dead when no project (live or recoverable) names it, no restore point names it, and it is older than 24 hours. ${count.restorePoints} restore point(s) were checked.${count.truncated ? " <b style='color:#ff6b6b'>The bucket has more files than one pass can list — the numbers are partial.</b>" : ""}</p>

<div class="cards">
  <div class="card"><div class="num">${mb(count.bytes)} MB</div><div class="label">In the bucket: ${count.files} files</div></div>
  <div class="card"><div class="num">${mb(count.inUseBytes)} MB</div><div class="label">In use: ${count.inUse} files${count.young ? ` (of which ${count.young} younger than 24 h, ${mb(count.youngBytes)} MB, not judged yet)` : ""}</div></div>
  <div class="card"><div class="num" style="color:#ff6b6b">${mb(count.deadBytes)} MB</div><div class="label">Dead: ${count.dead} files</div></div>
</div>

<h2>Dead files per account</h2>
<table><thead><tr><th>Account</th><th>Files</th><th>Size</th><th></th></tr></thead>
<tbody>${count.deadByOwner.map((o) => `<tr><td>${esc(who.get(o.userId) ?? o.userId)}</td><td>${o.files}</td><td>${mb(o.bytes)} MB</td>
  <td><form method="post" action="/analytics/dead-pictures/delete" onsubmit="return confirm('Delete ${o.files} dead picture file(s) of ${esc(who.get(o.userId) ?? o.userId).replace(/'/g, "")} for good (${mb(o.bytes)} MB)? Nothing any project or restore point holds is touched. This cannot be undone.')">
    <input type="hidden" name="owner" value="${esc(o.userId)}">
    <button class="expand-btn" style="color:#ff6b6b;margin:0">Delete this account's dead files</button></form></td></tr>`).join("") || `<tr><td colspan="4" class="meta">none</td></tr>`}</tbody></table>
<p class="meta">Deleting decides again at that moment (never from this page's count), one account at a time, and writes every deleted file to the worker log. Files younger than 24 hours are never touched.</p>

<h2>A few of them</h2>
<p class="meta">${count.deadSample.map(esc).join("<br>") || "none"}</p>
${SORT_SCRIPT}</body></html>`;
  return c.html(html);
});

// The delete itself (22 Sept). One account per press; the decision is taken
// afresh here. FH_E2E may move the clock, as for the count.
router.post("/analytics/dead-pictures/delete", async (c) => {
  const form = await c.req.parseBody();
  if (!c.env.IMAGES_BUCKET) return c.json({ error: "no bucket" }, 500);
  const owner = String(form["owner"] ?? c.req.query("owner") ?? "").trim();
  if (!owner) return c.json({ error: "owner_required", message: "one account at a time" }, 400);
  const nowRaw = form["now"] ?? c.req.query("now");
  const clock = c.env.FH_E2E === "1" && nowRaw ? Number(nowRaw) : Date.now();
  const result = await deleteDeadPictures(c.env.DB, c.env.IMAGES_BUCKET, owner, Number.isFinite(clock) ? clock : Date.now());
  if (c.req.query("format") === "json" || c.req.header("Accept")?.includes("application/json")) return c.json(result);
  const mb = (b: number) => (b / 1048576).toFixed(b < 10 * 1048576 ? 1 : 0);
  return c.html(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Deleted</title><style>${PAGE_STYLES}</style></head><body>
<p><a href="/analytics/dead-pictures">← Dead pictures</a></p>
<h1>Deleted ${result.deleted} dead picture file(s) — ${mb(result.bytesFreed)} MB freed</h1>
<p class="meta">Every file is listed in the worker log. Open the Dead pictures page again for the new count.</p>
${SORT_SCRIPT}</body></html>`);
});

export default router;
