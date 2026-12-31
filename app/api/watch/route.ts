import { noStore } from "@/lib/access";
import { hasStore } from "@/lib/store";
import { fromTimer, setTimer, timerCalled } from "@/lib/timer";
import { watch } from "@/lib/watch";

export const maxDuration = 60;

/** Called by the timer every five minutes while there are saved flights. */
export async function POST(request: Request) {
  if (!hasStore() || !(await fromTimer(request))) return new Response("No", { status: 401 });
  await timerCalled();
  const { flights, paused } = await watch();
  if (!flights.length) await setTimer(false, "");
  return Response.json({ watching: flights.length, paused }, noStore);
}
