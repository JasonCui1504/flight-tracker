import type { NextRequest } from "next/server";
import { access, noStore } from "@/lib/access";
import { parseFlightNumber } from "@/lib/airlines";
import { PausedError, STOP_AT } from "@/lib/budget";
import type { FlightReply } from "@/lib/flight";
import { role } from "@/lib/owner";
import { paidAnswer } from "@/lib/paid";
import { fromOf, onDay } from "@/lib/saved";
import { freeDetails, SourceError } from "@/lib/sources";
import { savedFlights } from "@/lib/store";

/** ?number=UA1. Times and gates need the access code (x-flights-code), since each lookup is billed. */
export async function GET(request: NextRequest) {
  const q = parseFlightNumber(request.nextUrl.searchParams.get("number")?.slice(0, 40) ?? "");
  if (!q) return Response.json({ error: "That doesn't look like a flight number. Try something like UA1." }, { status: 400 });

  try {
    const { paid, given } = access(request);
    const who = await role(request);
    if (paid && given && !who) return Response.json({ error: "That code isn't right." }, { status: 401, ...noStore });
    const viewer = who === "viewer" || undefined;
    // The view code covers the saved flights that are near enough to have details.
    const mine = viewer && (await savedFlights()).filter((s) => s.icao === q.icao && Math.abs(Date.parse(s.date) - Date.now()) < 4 * 86_400_000);

    let paused: string | undefined;
    if (who === "owner" || mine?.length) {
      try {
        const { at, used, flights } = await paidAnswer(q);
        const age = Math.max(0, Date.now() - at);
        const reply: FlightReply = mine
          ? { flights: [...new Set(mine.map((s) => onDay(flights, s.date, fromOf(s))))].filter((f) => f !== null), level: "full", locked: false, viewer, age }
          : { flights, level: "full", locked: false, age, spending: { used, limit: STOP_AT } };
        return Response.json(reply, noStore);
      } catch (e) {
        if (!(e instanceof PausedError)) throw e;
        paused = e.message; // the free details still work
      }
    }
    const reply: FlightReply = { flights: await freeDetails(q), level: "basic", locked: paid && !who, viewer, age: 0, paused };
    return Response.json(reply, noStore);
  } catch (e) {
    console.error(`flight ${q.icao}:`, e);
    const error = e instanceof SourceError ? e.message : "Couldn't look that flight up right now. Try again shortly.";
    return Response.json({ error }, { status: 502, ...noStore });
  }
}
