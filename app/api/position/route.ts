import type { NextRequest } from "next/server";
import { livePosition } from "@/lib/sources";

/** ?callsign=UAL1. Cached at the edge for a few seconds, to stay within the receivers' one-a-second limit. */
export async function GET(request: NextRequest) {
  const callsign = request.nextUrl.searchParams.get("callsign")?.toUpperCase() ?? "";
  if (!/^[A-Z0-9]{3,8}$/.test(callsign)) return Response.json({ error: "Invalid callsign" }, { status: 400 });
  try {
    return Response.json({ position: await livePosition(callsign) }, { headers: { "Cache-Control": "public, max-age=0, s-maxage=12" } });
  } catch (e) {
    console.error(`position ${callsign}:`, e);
    return Response.json({ error: "Live positions aren't available right now." }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
