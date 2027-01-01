// Every FlightAware lookup of a flight goes through here.
import { unstable_cache } from "next/cache";
import { airlineByCode } from "./airlines";
import { checkBudget, monthEnd, PATHS_STOP_AT, spentThisMonth, STOP_AT } from "./budget";
import { answerKeeps, type Flight } from "./flight";
import { legsOn, type Spending } from "./saved";
import { aeroFlights, aeroSchedule } from "./sources";

const MINUTE = 60_000;

// Everyone looking at the same flight shares one paid lookup, and none is made
// unless there's allowance left (errors aren't cached). The time window is part
// of the key because this cache otherwise hands out an expired answer once
// before replacing it, however old it is.
const lookUp = unstable_cache(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the window is only there to be part of the key
  async (ident: string, icao: string, _window: string) => {
    const key = process.env.FLIGHTAWARE_API_KEY!;
    const used = await checkBudget(key);
    return { at: Date.now(), used, flights: await aeroFlights({ ident, icao, airline: airlineByCode(icao.slice(0, 3)) }, key) };
  },
  ["aero-v3"],
  { revalidate: 6 * 3600 },
);

/** An answer that's still good for this flight's stage (or no older than `maxAge`), or a fresh one. */
export async function paidAnswer({ ident, icao }: { ident: string; icao: string }, maxAge?: number) {
  const now = Date.now();
  const window = (minutes: number) => `${minutes}:${Math.floor(now / (minutes * MINUTE))}`;
  // Longest-lived first. A miss makes the lookup, so its age is 0 and it's used;
  // the shorter windows are only reached when an answer has gone stale.
  for (const minutes of [360, 60, 30, 15]) {
    const answer = await lookUp(ident, icao, window(minutes));
    if (now - answer.at < (maxAge ?? answerKeeps(answer.flights, now))) return answer;
  }
  return lookUp(ident, icao, window(4));
}

// Beyond two days ahead only the timetable knows a flight, at $0.02 a look.
// It's asked once, when a flight is saved.
const timetable = unstable_cache(
  async (ident: string, icao: string, date: string) => {
    const key = process.env.FLIGHTAWARE_API_KEY!;
    await checkBudget(key, Date.now(), PATHS_STOP_AT);
    return aeroSchedule({ ident, icao, airline: airlineByCode(icao.slice(0, 3)) }, date, key);
  },
  ["schedule-v2"],
  { revalidate: 24 * 3600 },
);

/** Everything flown under this number on a given day, up to a year ahead. `checked` is 0 when that isn't known. */
export async function legs(q: { ident: string; icao: string }, date: string): Promise<{ flights: Flight[]; checked: number }> {
  const ahead = Date.parse(`${date}T00:00:00Z`) - Date.now();
  if (ahead < 36 * 3_600_000) {
    const { at, flights } = await paidAnswer(q);
    return { flights: legsOn(flights, date), checked: at };
  }
  // Not having the times yet is no reason not to save it.
  const flights = await timetable(q.ident, q.icao, date).catch((e) => {
    console.warn(`timetable ${q.icao} ${date}:`, e);
    return [];
  });
  return { flights: legsOn(flights, date), checked: flights.length ? Date.now() : 0 };
}

// FlightAware's own figure is up to 10 minutes old, so there's no use asking for it every minute.
const usage = unstable_cache(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the window is only there to be part of the key
  async (_window: number) => ({ used: await spentThisMonth(process.env.FLIGHTAWARE_API_KEY!) }),
  ["usage-v1"],
  { revalidate: 3600 },
);

/** What this month has cost so far, for the owner to see. */
export async function spending(now = Date.now()): Promise<Spending> {
  const { used } = await usage(Math.floor(now / (3 * MINUTE))).catch(() => ({ used: null }));
  return { used, limit: STOP_AT, resets: monthEnd(now) };
}
