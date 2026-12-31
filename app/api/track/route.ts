import { unstable_cache } from "next/cache";
import type { NextRequest } from "next/server";
import { noStore } from "@/lib/access";
import { checkBudget, PATHS_STOP_AT } from "@/lib/budget";
import { role } from "@/lib/owner";
import { savedFlights } from "@/lib/store";
import { aeroTrack, recordedTrack } from "@/lib/sources";

// As with flight lookups: shared by everyone, the time window is part of the
// key, and nothing is spent unless there's allowance left.
const paidTrack = unstable_cache(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the window is only there to be part of the key
  async (id: string, _window: string) => {
    const key = process.env.FLIGHTAWARE_API_KEY!;
    await checkBudget(key, Date.now(), PATHS_STOP_AT);
    return aeroTrack(id, key);
  },
  ["track-v1"],
  { revalidate: 24 * 3600 },
);

/** The owner can see any flight; the view code covers the saved ones. */
async function allowed(request: Request, id: string): Promise<boolean> {
  const who = await role(request);
  return who === "owner" || (who === "viewer" && (await savedFlights()).some((s) => s.flight?.id.split(" ")[0] === id));
}

/**
 * The path a flight has flown. ?callsign=UAL1&hex=a1b2c3 finds a free recording
 * of a plane that's in the air. ?id= is FlightAware's id for the flight, used
 * when there's none (with the access code, or the view code for a saved flight); &over=1 once it has landed.
 */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const [callsign, hex, id] = [q.get("callsign") ?? "", q.get("hex") ?? "", q.get("id") ?? ""];
  if (/^[A-Z0-9]{3,8}$/.test(callsign) && /^[0-9a-f]{6}$/i.test(hex)) {
    const track = await recordedTrack(hex, callsign);
    if (track) return Response.json({ track, source: "adsb.lol" }, { headers: { "Cache-Control": "public, max-age=0, s-maxage=300" } });
  }
  if (/^[\w:-]{6,64}$/.test(id)) {
    try {
      if (!(await allowed(request, id))) return Response.json({ track: null }, noStore);
      const window = q.get("over") ? "over" : `${Math.floor(Date.now() / (15 * 60_000))}`;
      const track = await paidTrack(id, window);
      if (track) return Response.json({ track, source: "FlightAware" }, noStore);
    } catch (e) {
      console.warn(`track ${id}:`, e); // The map falls back to the direct line.
    }
  }
  return Response.json({ track: null }, noStore);
}
