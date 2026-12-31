// The timer that has saved flights checked while nobody has the site open: a
// GitHub Actions schedule (.github/workflows/flight-alerts.yml) calls
// /api/watch about every five minutes. (Vercel's own timer runs once a day on
// the free plan.) Both sides know CRON_SECRET.
import { timingSafeEqual } from "node:crypto";
import { getValue, setValue } from "./store.ts";

export const hasTimer = () => Boolean(process.env.CRON_SECRET);

export function fromTimer(request: Request): boolean {
  if (!hasTimer()) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const right = Buffer.from(`Bearer ${process.env.CRON_SECRET}`);
  return given.length === right.length && timingSafeEqual(given, right);
}

const HEARD = "timer-heard";
export const timerCalled = () => setValue(HEARD, String(Date.now()));
/** How long ago it last called, in ms. */
export async function timerAge(): Promise<number | "never"> {
  const heard = await getValue(HEARD);
  return heard ? Math.max(0, Date.now() - Number(heard)) : "never";
}
