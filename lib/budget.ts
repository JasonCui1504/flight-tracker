// Keeps FlightAware inside its free monthly allowance. FlightAware has no
// spending cap of its own, so the site asks what the account has used (which is
// free) before every paid lookup, and stops at STOP_AT.
//
// Why $4.50 when $5 is free: FlightAware's figure can be 10 minutes old. The
// Personal plan allows 10 lookups a minute at $0.005 each, $0.05 a minute, so
// the last 50 cents covers those 10 minutes at the fastest possible use. Don't
// raise it further.
export const STOP_AT = 4.5;

/**
 * Recorded flight paths cost $0.012 and timetables $0.02 instead, and are only
 * nice to have, so they stop here. That keeps the last $1.50 for times and gates, and $5 out of reach
 * even if the last 10 minutes were all paths ($1.20); timetables are only asked for
 * when someone saves a flight.
 */
export const PATHS_STOP_AT = 3;

/** Paid lookups are off: the allowance is nearly used, or we couldn't tell. Its message can be shown to the visitor. */
export class PausedError extends Error {}

/**
 * The start of the month to count spending from (UTC). For the first 12 hours of
 * a month the one before still counts too, whichever time zone the bill is in.
 */
export function monthStart(now: number): string {
  const d = new Date(now - 12 * 3_600_000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 10);
}

/** The day the count starts over, for the month being counted now. */
export function monthEnd(now: number): string {
  const d = new Date(monthStart(now));
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
}

/** Dollars used this month across all the account's keys. Asking is free. Throws PausedError if there's no telling. */
export async function spentThisMonth(key: string, now = Date.now()): Promise<number> {
  let spent: unknown;
  try {
    const r = await fetch(`https://aeroapi.flightaware.com/aeroapi/account/usage?start=${monthStart(now)}&all_keys=true`, {
      headers: { accept: "application/json", "x-apikey": key },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (r.status === 401 || r.status === 403) throw new PausedError("FlightAware turned down the site's API key, so times and gates are off.");
    if (!r.ok) throw new Error(`usage ${r.status}`);
    spent = ((await r.json()) as { total_cost?: unknown }).total_cost;
    if (typeof spent !== "number" || !Number.isFinite(spent) || spent < 0) throw new Error(`usage total_cost: ${spent}`);
  } catch (e) {
    console.error("budget:", e);
    if (e instanceof PausedError) throw e;
    throw new PausedError("Couldn't check this month's FlightAware spending, so times and gates are paused. Try again in a minute.");
  }
  return spent;
}

/** What's been used, if a paid lookup is safe. Throws PausedError otherwise. */
export async function checkBudget(key: string, now = Date.now(), stopAt = STOP_AT): Promise<number> {
  const spent = await spentThisMonth(key, now);
  if (spent >= stopAt) throw new PausedError("Times and gates are paused until next month, to stay inside FlightAware's free allowance.");
  return spent;
}
