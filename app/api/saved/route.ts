import { noStore } from "@/lib/access";
import { parseFlightNumber } from "@/lib/airlines";
import { PausedError } from "@/lib/budget";
import { SourceError } from "@/lib/sources";
import { forOwner, forViewers } from "@/lib/owner";
import { flightOn } from "@/lib/paid";
import { toldOf, type Saved, type SavedReply } from "@/lib/saved";
import { putSaved, removeSaved, savedFlights } from "@/lib/store";
import { hasTimer, setTimer, siteFor, timerHeard } from "@/lib/timer";
import { watch } from "@/lib/watch";

const DAY = 86_400_000;
const MOST = 40;

const timer = (on: boolean, request: Request) => setTimer(on, siteFor(request)).catch((e) => console.error("timer:", e));

export const GET = forViewers(async (request, who) => {
  const { flights, paused } = await watch();
  if (who === "viewer") return Response.json({ flights, viewer: true, alerts: false, timer: null, paused } satisfies SavedReply, noStore);
  await timer(flights.length > 0, request);
  const reply: SavedReply = { flights, viewer: false, alerts: hasTimer(), timer: hasTimer() && flights.length ? Date.now() - (await timerHeard()) : null, paused };
  return Response.json(reply, noStore);
});

/** Body: { number: "UA1450", date: "2027-01-05" }, the day it leaves. */
export const POST = forOwner(async (request) => {
  const body = (await request.json().catch(() => ({}))) as { number?: unknown; date?: unknown };
  const bad = (error: string, status = 400) => Response.json({ error }, { status, ...noStore });
  const q = parseFlightNumber(String(body.number ?? "").slice(0, 40));
  if (!q) return bad("That doesn't look like a flight number. Try something like UA1.");
  const date = String(body.date ?? "");
  const day = /^\d{4}-\d\d-\d\d$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  if (!Number.isFinite(day)) return bad("Pick the day it leaves.");
  if (day < Date.now() - 2 * DAY) return bad("That day has passed.");
  if (day > Date.now() + 360 * DAY) return bad("That's too far ahead. Airlines publish flights up to about a year out.");
  const id = `${q.icao}-${date}`;
  const list = await savedFlights();
  if (list.some((s) => s.id === id)) return bad(`${q.ident} on that day is already saved.`, 409);
  if (list.length >= MOST) return bad(`You can save up to ${MOST} flights. Remove one first.`);

  let found: { flight: Saved["flight"]; checked: number } = { flight: null, checked: 0 };
  try {
    found = await flightOn(q, date);
  } catch (e) {
    if (!(e instanceof PausedError || e instanceof SourceError)) throw e; // Saved anyway; its details come later.
  }
  if (!found.flight && found.checked && day < Date.now() + 1.5 * DAY) return bad(`There's no ${q.ident} leaving on that day. Check the number and the date.`, 404);
  const saved: Saved = { id, ident: q.ident, icao: q.icao, date, flight: found.flight, checked: found.checked, told: found.flight && toldOf(found.flight) };
  await putSaved(saved);
  await timer(true, request);
  return Response.json({ saved }, noStore);
});

export const DELETE = forOwner(async (request) => {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (id) await removeSaved(id);
  await timer((await savedFlights()).length > 0, request);
  return Response.json({ ok: true }, noStore);
});
