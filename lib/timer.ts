// The timer that has saved flights checked while nobody has the site open:
// Upstash QStash calls /api/watch every five minutes, but only while there are
// flights to watch. (Vercel's own timer runs once a day on the free plan.)
import { randomBytes, timingSafeEqual } from "node:crypto";
import { lasting, redis } from "./store.ts";

const ID = "flights-watch";
const RUNNING = "flights:timer";
const HEARD = "flights:timer-heard";

export const hasTimer = () => Boolean(process.env.QSTASH_TOKEN);

const secret = () => lasting("flights:timer-secret", () => randomBytes(32).toString("hex"));

async function qstash(method: string, path: string, headers: Record<string, string> = {}) {
  const base = (process.env.QSTASH_URL ?? "https://qstash.upstash.io").replace(/\/$/, "");
  const r = await fetch(`${base}/v2/schedules/${path}`, { method, headers: { authorization: `Bearer ${process.env.QSTASH_TOKEN}`, ...headers }, cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!r.ok && !(method === "DELETE" && r.status === 404)) throw new Error(`qstash ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

/**
 * The address the timer should call. The one its owner is using is known to
 * work, which a domain added in Vercel may not yet; but a single deployment's
 * own address sits behind Vercel's login, so there it's the project's.
 */
export function siteFor(request: Request, env: Record<string, string | undefined> = process.env): string {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
  const own = env.VERCEL_ENV && (env.VERCEL_ENV !== "production" || host === env.VERCEL_URL || host === env.VERCEL_BRANCH_URL);
  if (own && env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return `${env.VERCEL_ENV ? "https:" : url.protocol}//${host}`;
}

/** Starts or stops it as needed. */
export async function setTimer(on: boolean, site: string): Promise<void> {
  if (!hasTimer()) return;
  const running = await redis<string | null>("GET", RUNNING);
  if (on && running !== site) {
    await qstash("POST", `${site}/api/watch`, { "Upstash-Cron": "*/5 * * * *", "Upstash-Schedule-Id": ID, "Upstash-Method": "POST", "Upstash-Retries": "0", "Upstash-Forward-Authorization": `Bearer ${await secret()}` });
    await redis("SET", RUNNING, site);
    await redis("SET", HEARD, Date.now()); // so it has time for its first call before it counts as silent
  } else if (!on && running) {
    await qstash("DELETE", ID);
    await redis("DEL", RUNNING);
  }
}

export const timerCalled = () => redis("SET", HEARD, Date.now());
/** When it last called (or was started), in ms. */
export const timerHeard = async () => Number((await redis<string | null>("GET", HEARD)) ?? 0);

export async function fromTimer(request: Request): Promise<boolean> {
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const right = Buffer.from(`Bearer ${await secret()}`);
  return given.length === right.length && timingSafeEqual(given, right);
}
