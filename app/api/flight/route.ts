import { createHash, timingSafeEqual } from "node:crypto";
import { unstable_cache } from "next/cache";
import type { NextRequest } from "next/server";
import { airlineByCode, parseFlightNumber } from "@/lib/airlines";
import { checkBudget, PausedError, STOP_AT } from "@/lib/budget";
import { answerKeeps, type FlightReply } from "@/lib/flight";
import { aeroFlights, freeDetails, SourceError } from "@/lib/sources";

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

/** An answer that's still good for this flight's stage, or a fresh one. */
async function paidAnswer({ ident, icao }: { ident: string; icao: string }) {
  const now = Date.now();
  const window = (minutes: number) => `${minutes}:${Math.floor(now / (minutes * MINUTE))}`;
  // Longest-lived first. A miss makes the lookup, so its age is 0 and it's used;
  // the shorter windows are only reached when an answer has gone stale.
  for (const minutes of [360, 60, 30, 15]) {
    const answer = await lookUp(ident, icao, window(minutes));
    if (now - answer.at < answerKeeps(answer.flights, now)) return answer;
  }
  return lookUp(ident, icao, window(4));
}

const digest = (s: string) => createHash("sha256").update(s).digest();
const noStore = { headers: { "Cache-Control": "no-store" } };

/** ?number=UA1. Times and gates need the access code (x-flights-code), since each lookup is billed. */
export async function GET(request: NextRequest) {
  const q = parseFlightNumber(request.nextUrl.searchParams.get("number")?.slice(0, 40) ?? "");
  if (!q) return Response.json({ error: "That doesn't look like a flight number. Try something like UA1." }, { status: 400 });

  const secret = process.env.FLIGHTS_ACCESS_CODE;
  const paid = Boolean(process.env.FLIGHTAWARE_API_KEY && secret);
  const given = request.headers.get("x-flights-code");
  const unlocked = paid && given !== null && timingSafeEqual(digest(given), digest(secret!));
  if (paid && given !== null && !unlocked) return Response.json({ error: "That access code isn't right." }, { status: 401, ...noStore });

  try {
    let paused: string | undefined;
    if (unlocked) {
      try {
        const { at, used, flights } = await paidAnswer(q);
        const reply: FlightReply = { flights, level: "full", locked: false, age: Math.max(0, Date.now() - at), spending: { used, limit: STOP_AT } };
        return Response.json(reply, noStore);
      } catch (e) {
        if (!(e instanceof PausedError)) throw e;
        paused = e.message; // the free details still work
      }
    }
    const reply: FlightReply = { flights: await freeDetails(q), level: "basic", locked: paid && !unlocked, age: 0, paused };
    return Response.json(reply, noStore);
  } catch (e) {
    console.error(`flight ${q.icao}:`, e);
    const error = e instanceof SourceError ? e.message : "Couldn't look that flight up right now. Try again shortly.";
    return Response.json({ error }, { status: 502, ...noStore });
  }
}
