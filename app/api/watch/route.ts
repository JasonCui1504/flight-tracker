import { noStore } from "@/lib/access";
import { hasStore } from "@/lib/store";
import { fromTimer, timerCalled } from "@/lib/timer";
import { watch } from "@/lib/watch";

export const maxDuration = 60;

/** Called by the timer about every five minutes. */
export async function POST(request: Request) {
  if (!fromTimer(request)) return Response.json({ error: "No" }, { status: 401, ...noStore });
  if (!hasStore()) return Response.json({ error: "No database yet" }, { status: 503, ...noStore });
  await timerCalled();
  const { flights, paused } = await watch();
  return Response.json({ watching: flights.length, paused }, noStore);
}
