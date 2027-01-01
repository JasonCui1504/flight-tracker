import { noStore } from "@/lib/access";
import { parseFlightNumber } from "@/lib/airlines";
import { PausedError } from "@/lib/budget";
import { SourceError } from "@/lib/sources";
import { forOwner, forViewers } from "@/lib/owner";
import { legs, spending } from "@/lib/paid";
import { fromOf, onDay, toldOf, toLeg, type Saved, type SavedReply, type SaveReply } from "@/lib/saved";
import { lock, putSaved, removeSaved, savedFlights, unlock, updateSaved } from "@/lib/store";
import { hasTimer, timerAge } from "@/lib/timer";
import { watch } from "@/lib/watch";

const DAY = 86_400_000;
const MOST = 40;

export const GET = forViewers(async (_, who) => {
  const { flights, paused } = await watch();
  if (who === "viewer") return Response.json({ flights, viewer: true, alerts: false, timer: null, paused } satisfies SavedReply, noStore);
  const [timer, spent] = await Promise.all([hasTimer() && flights.length ? timerAge() : null, spending()]);
  const reply: SavedReply = { flights, viewer: false, alerts: hasTimer(), timer, spending: spent, paused };
  return Response.json(reply, noStore);
});

const bad = (error: string, status = 400) => Response.json({ error }, { status, ...noStore });
const answer = (reply: SaveReply) => Response.json(reply, noStore);
const airportCode = (x: unknown) => (typeof x === "string" && /^[A-Z0-9]{3,4}$/.test(x) ? x : undefined);

/** Its flights that day. None, if FlightAware can't be asked just now. */
const look = (q: { ident: string; icao: string }, date: string) =>
  legs(q, date).catch((e) => {
    if (e instanceof PausedError || e instanceof SourceError) return { flights: [], checked: 0 };
    throw e;
  });

/**
 * Body: { number: "UA1450", date: "2027-01-05" }, the day it leaves. When the
 * number has several flights that day, it answers with those to `choose` from,
 * and is called again with `from`, the departure airport.
 */
export const POST = forOwner(async (request) => {
  const body = (await request.json().catch(() => ({}))) as { number?: unknown; date?: unknown; from?: unknown };
  const q = parseFlightNumber(String(body.number ?? "").slice(0, 40));
  if (!q) return bad("That doesn't look like a flight number. Try something like UA1.");
  const date = String(body.date ?? "");
  const day = /^\d{4}-\d\d-\d\d$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  if (!Number.isFinite(day)) return bad("Pick the day it leaves.");
  if (day < Date.now() - 2 * DAY) return bad("That day has passed.");
  if (day > Date.now() + 360 * DAY) return bad("That's too far ahead. Airlines publish flights up to about a year out.");
  const list = await savedFlights();
  const same = list.filter((s) => s.icao === q.icao && s.date === date);
  const from = airportCode(body.from);
  const already = () => bad(`${q.ident} on that day is already saved.`, 409);
  if (same.some((s) => s.legs === 1 || (from && fromOf(s) === from))) return already();
  if (list.length >= MOST) return bad(`You can save up to ${MOST} flights. Remove one first.`);

  const { flights, checked } = await look(q, date);
  if (!flights.length && checked && day < Date.now() + 1.5 * DAY) return bad(`There's no ${q.ident} leaving on that day. Check the number and the date.`, 404);
  const open = flights.filter((f) => f.phase !== "arrived" && f.phase !== "cancelled");
  if (!from && open.length > 1) return answer({ choose: open.map(toLeg) });
  const flight = from ? onDay(flights, date, from) : (open[0] ?? flights.at(-1) ?? null);
  if (from && flights.length && !flight) return bad(`${q.ident} doesn't leave from ${from} on that day.`, 404);
  const leaves = flight?.from?.code;
  if (same.some((s) => !leaves || !fromOf(s) || fromOf(s) === leaves)) return already();
  const saved: Saved = { id: [q.icao, date, leaves].filter(Boolean).join("-"), ident: q.ident, icao: q.icao, date, from, legs: flights.length || undefined, flight, checked, told: flight && toldOf(flight) };
  await putSaved(saved);
  return answer({ saved });
});

/** Changes which of the number's flights that day is meant. Body: { id }, which answers with those to `choose` from, then { id, from }. */
export const PATCH = forOwner(async (request) => {
  const body = (await request.json().catch(() => ({}))) as { id?: unknown; from?: unknown };
  const s = (await savedFlights()).find((x) => x.id === body.id);
  if (!s) return bad("That flight isn't saved any more.", 404);
  const { flights, checked } = await look(s, s.date);
  if (!flights.length) return bad("Couldn't look up its other flights right now. Try again later.", 502);
  const from = airportCode(body.from);
  const flight = from && onDay(flights, s.date, from);
  if (from && !flight) return bad(`${s.ident} doesn't leave from ${from} on that day.`, 404);
  // Not in the middle of a check, which would write the old one back.
  if (!(await lock("watching", 20))) return bad("Your flights are being checked right now. Try again in a few seconds.", 503);
  try {
    await updateSaved({ ...s, legs: flights.length, ...(flight && { from, flight, checked, told: toldOf(flight) }) });
  } finally {
    await unlock("watching");
  }
  return answer(flight ? {} : { choose: flights.map(toLeg) });
});

export const DELETE = forOwner(async (request) => {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (id) await removeSaved(id);
  return Response.json({ ok: true }, noStore);
});
