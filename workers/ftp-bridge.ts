/**
 * FTP bridge for cameras with built-in FTP (Canon / Nikon / Sony "FTP transfer").
 *
 *   node --experimental-strip-types workers/ftp-bridge.ts
 *
 * Each live event has its own FTP username + password (shown on the studio's event page).
 * The bridge never touches the database or storage: it checks logins and forwards every
 * finished photo to the app over HTTPS, so the app's quota, dedup and thumbnail rules apply.
 *
 * Env:
 *   APP_URL         https://your-app.com            (default http://localhost:3000)
 *   BRIDGE_SECRET   same value as the app's BRIDGE_SECRET (16+ chars)
 *   FTP_PORT        2121
 *   FTP_PASV_URL    public IP / hostname cameras connect to (required behind NAT / in the cloud)
 *   FTP_PASV_MIN    30000
 *   FTP_PASV_MAX    30100
 */
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import FtpSrv from "ftp-srv";

const APP_URL = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
const SECRET = process.env.BRIDGE_SECRET ?? "";
const PORT = Number(process.env.FTP_PORT ?? 2121);
const PASV_URL = process.env.FTP_PASV_URL ?? "127.0.0.1";
const PASV_MIN = Number(process.env.FTP_PASV_MIN ?? 30000);
const PASV_MAX = Number(process.env.FTP_PASV_MAX ?? 30100);
const SPOOL = path.join(os.tmpdir(), "arl-ftp-spool");
const IMAGE = /\.(jpe?g|png|webp)$/i;
const MAX_BYTES = 60 * 1024 * 1024;

if (SECRET.length < 16) {
  console.error("BRIDGE_SECRET must be set (16+ characters) and match the app.");
  process.exit(1);
}

const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function checkLogin(username: string, password: string): Promise<string | null> {
  const res = await fetch(`${APP_URL}/api/device/ftp-auth`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bridge-secret": SECRET },
    body: JSON.stringify({ username, password }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { ok?: boolean; event_id?: string; accepting_photos?: boolean };
  return body.ok && body.event_id ? body.event_id : null;
}

/** Sends one file; retries network / 5xx errors. Returns true when the app has it (or will never take it). */
async function forward(eventId: string, file: string): Promise<boolean> {
  const info = await stat(file);
  if (!info.size) return true;
  if (info.size > MAX_BYTES) {
    log("skip (too large)", path.basename(file));
    return true;
  }
  const body = await readFile(file);
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const res = await fetch(`${APP_URL}/api/events/${eventId}/photos`, {
        method: "POST",
        headers: {
          "content-type": "application/octet-stream",
          "x-bridge-secret": SECRET,
          "x-filename": encodeURIComponent(path.basename(file)),
        },
        body,
        signal: AbortSignal.timeout(120_000),
      });
      if (res.ok) {
        const r = (await res.json()) as { duplicate?: boolean };
        log(r.duplicate ? "duplicate" : "uploaded", eventId, path.basename(file));
        return true;
      }
      const msg = ((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText;
      if (res.status < 500 || res.status === 507) {
        log(`rejected ${res.status}`, path.basename(file), msg);
        return true; // permanent: wrong format, storage full, event ended…
      }
      log(`server error ${res.status} (try ${attempt})`, msg);
    } catch (e) {
      log(`network error (try ${attempt})`, e instanceof Error ? e.message : e);
    }
    await sleep(Math.min(30_000, 1000 * 2 ** attempt));
  }
  return false;
}

async function* walk(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile()) yield full;
  }
}

interface Session {
  eventId: string;
  root: string;
  chain: Promise<void>;
}
const sessions = new Map<string, Session>();

/** Forwards every finished image in the session folder. Runs one at a time per connection. */
function sweep(s: Session) {
  s.chain = s.chain.then(async () => {
    for await (const file of walk(s.root)) {
      if (!IMAGE.test(file)) continue; // camera temp files are renamed to .jpg when complete
      const done = await forward(s.eventId, file).catch(() => false);
      if (done) await rm(file, { force: true });
    }
  });
  return s.chain;
}

const server = new FtpSrv({
  url: `ftp://0.0.0.0:${PORT}`,
  pasv_url: PASV_URL,
  pasv_min: PASV_MIN,
  pasv_max: PASV_MAX,
  anonymous: false,
  greeting: ["AR Living Albums · live camera upload"],
  // Block commands cameras never need.
  blacklist: ["RETR", "DELE", "RMD", "SITE", "CHMOD"],
});

server.on("login", ({ connection, username, password }, resolve, reject) => {
  checkLogin(username.trim().toLowerCase(), password)
    .then(async (eventId) => {
      if (!eventId) return reject(new Error("Invalid username or password"));
      const root = path.join(SPOOL, connection.id);
      await mkdir(root, { recursive: true });
      const s: Session = { eventId, root, chain: Promise.resolve() };
      sessions.set(connection.id, s);
      connection.on("STOR", (err: Error | null) => {
        if (!err) void sweep(s);
      });
      connection.on("RNTO", (err: Error | null) => {
        if (!err) void sweep(s);
      });
      log("login", username, "→ event", eventId, connection.ip);
      resolve({ root });
    })
    .catch((e: unknown) => {
      log("login check failed", e instanceof Error ? e.message : e);
      reject(new Error("Login service unavailable, try again"));
    });
});

server.on("disconnect", ({ id }) => {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  void sweep(s)
    .catch(() => undefined)
    .finally(() => rm(s.root, { recursive: true, force: true }));
});

server.on("client-error", ({ context, error }) => log("client error", context, error.message));

await mkdir(SPOOL, { recursive: true });
await server.listen();
log(`FTP bridge on :${PORT} (passive ${PASV_URL}:${PASV_MIN}-${PASV_MAX}) → ${APP_URL}`);

const shutdown = async () => {
  log("shutting down…");
  await Promise.allSettled([...sessions.values()].map((s) => sweep(s)));
  await server.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
