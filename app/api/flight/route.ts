import { createHash, timingSafeEqual } from "node:crypto";
import { unstable_cache } from "next/cache";
import type { NextRequest } from "next/server";
import { parseFlightNumber } from "@/lib/airlines";
import type { FlightReply } from "@/lib/flight";
import { aeroFlights, SourceError, usualRoute } from "@/lib/sources";

const CACHE_SECONDS = 4 * 60;

// Everyone looking at the same flight shares one paid query. The time window is
// part of the key because this cache otherwise hands out an expired answer once
// before replacing it, however old it is.
const cachedAero = unstable_cache(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- only there to be part of the key
  (icao: string, _window: number) => aeroFlights(icao, process.env.FLIGHTAWARE_API_KEY!),
  ["aero-v1"],
  { revalidate: CACHE_SECONDS },
);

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
    const reply: FlightReply = unlocked
      ? { flights: await cachedAero(q.icao, Math.floor(Date.now() / (CACHE_SECONDS * 1000))), level: "full", locked: false }
      : { flights: await usualRoute(q), level: "basic", locked: paid };
    return Response.json(reply, noStore);
  } catch (e) {
    console.error(`flight ${q.icao}:`, e);
    const error = e instanceof SourceError ? e.message : "Couldn't look that flight up right now. Try again shortly.";
    return Response.json({ error }, { status: 502, ...noStore });
  }
}
