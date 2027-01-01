// Saved flights: when each is worth checking, and what's worth telling its owner. Used by server and browser.
import { arrival, delayMinutes, departure, type Flight, type Phase } from "./flight.ts";
import { span, time } from "./format.ts";

/** What the owner was last told, so they're only told what's new. */
export type Told = { phase: Phase; delay: number; gate: string | null };
export type Saved = {
  id: string;
  ident: string;
  icao: string;
  /** Departure day where it leaves from, "2027-01-05". */
  date: string;
  /** The departure airport its owner picked, when the number has several flights that day. */
  from?: string;
  /** How many it has that day, once known. */
  legs?: number;
  flight: Flight | null;
  /** When FlightAware was last asked about it, in ms (0: never). */
  checked: number;
  told: Told | null;
};
/** FlightAware this month, in dollars. `used` is null when it can't be read. `resets` is a day, "2027-02-01". */
export type Spending = { used: number | null; limit: number; resets: string };
/** What following one saved flight to its gate costs, about: see nextCheck. */
export const FLIGHT_COST = 0.15;

export type SavedReply = {
  flights: Saved[];
  /** Seen with the view code: nothing can be changed. */
  viewer: boolean;
  /** Whether alerts can be sent while the site is closed. */
  alerts: boolean;
  /** How long ago the background timer last called, in ms; null when it has nothing to do. */
  timer: number | "never" | null;
  /** The owner only. */
  spending?: Spending;
  paused?: string;
};

const MIN = 60_000;
const HOUR = 60 * MIN;
const ms = (iso: string | null) => (iso ? Date.parse(iso) : NaN);

export const localDay = (iso: string, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

/** Everything flown under one number on this day, by planned time at each departure airport. Often several: some airlines send one number on through a string of cities. */
export function legsOn(flights: Flight[], date: string): Flight[] {
  const planned = (f: Flight) => departure(f).scheduled ?? departure(f).latest;
  const seen = new Set<string>();
  return flights
    .filter((f) => {
      const out = planned(f);
      if (!out || !f.from || localDay(out, f.from.tz) !== date) return false;
      const key = `${f.from.code} ${f.to?.code} ${out}`;
      return !seen.has(key) && seen.add(key);
    })
    .sort((a, b) => ms(planned(a)) - ms(planned(b)));
}

const over = (f: Flight) => f.phase === "arrived" || f.phase === "cancelled";

/** The one that leaves `from` this airport. Without that, the first that isn't over. */
export function onDay(flights: Flight[], date: string, from?: string): Flight | null {
  const hits = legsOn(flights, date).filter((f) => !from || f.from!.code === from);
  return hits.find((f) => !over(f)) ?? hits.at(-1) ?? null;
}

/** The airport a saved flight leaves from: the one picked, or else the one it was saved with. */
export const fromOf = (s: Pick<Saved, "from" | "flight">) => s.from ?? s.flight?.from?.code;

/** One of the flights to pick from. */
export type Leg = { from: string; to: string; leaves: string; arrives: string | null; fromTz: string; toTz: string };
export const toLeg = (f: Flight): Leg => ({ from: f.from!.code, to: f.to?.code ?? "", leaves: departure(f).latest!, arrives: arrival(f).latest, fromTz: f.from!.tz, toTz: f.to?.tz ?? "UTC" });
/** What saving or changing a flight answers when there's more than one. */
export type SaveReply = { saved?: Saved; choose?: Leg[] };

/** Opens it on the live page. */
export const trackerLink = (s: Pick<Saved, "ident" | "date" | "from" | "flight">) => `/?${new URLSearchParams({ f: s.ident, d: s.date, ...(fromOf(s) && { from: fromOf(s)! }) })}`;

/**
 * When to ask FlightAware about it next (Infinity: it's over). Asking costs
 * about half a cent, so it's often only around the four moments that matter;
 * about 25 to 30 times for one flight, 15 cents.
 */
export function nextCheck(s: Pick<Saved, "date" | "flight" | "checked">, now: number): number {
  const f = s.flight;
  const day = Date.parse(`${s.date}T00:00:00Z`);
  if (!f) return now > day + 60 * HOUR ? Infinity : Math.max(day - 24 * HOUR, s.checked + 6 * HOUR);
  const after = (minutes: number) => s.checked + minutes * MIN;
  if (f.phase === "arrived" || f.phase === "cancelled") return Infinity;
  if (f.phase === "landed") return now - ms(f.on.latest) > 2 * HOUR ? Infinity : after(5);
  if (f.phase === "air" || f.phase === "taxiing") {
    const land = ms(f.on.latest ?? f.in.latest);
    if (now - (Number.isFinite(land) ? land : day) > 12 * HOUR) return Infinity;
    if (f.phase === "taxiing") return after(5);
    const left = land - s.checked;
    return left > 40 * MIN ? Math.min(after(60), land - 30 * MIN) : left > 10 * MIN ? land - 5 * MIN : after(5);
  }
  const dep = ms(departure(f).latest);
  if (!Number.isFinite(dep)) return after(360);
  if (now - dep > 12 * HOUR) return Infinity;
  const left = dep - s.checked;
  if (left > 24 * HOUR) return dep - 24 * HOUR;
  if (left > 3 * HOUR) return Math.min(after(360), dep - 3 * HOUR);
  return after(left > HOUR ? 30 : left > 0 ? 10 : 5);
}

export type Punctuality = "ontime" | "late" | "early" | "cancelled";

/**
 * How it's doing, or null while only the timetable is known. Until it takes off
 * that's about leaving, and from then on about arriving. Late starts at 15
 * minutes, as in the past-performance records.
 */
export function punctuality(f: Flight): { is: Punctuality; text: string } | null {
  if (f.phase === "cancelled") return { is: "cancelled", text: "Cancelled" };
  if (f.id.startsWith("plan-") || f.phase === "unknown") return null;
  const min = delayMinutes(f.phase === "scheduled" || f.phase === "taxiing" ? departure(f) : arrival(f));
  if (min === null) return null;
  if (min >= 15) return { is: "late", text: `${span(min * MIN)} late` };
  if (min <= -5) return { is: "early", text: `${span(-min * MIN)} early` };
  return { is: "ontime", text: "On time" };
}

/** "Upcoming in 5 hours" from a day before: whole hours, rounded down, so never more time than there is. Before that, `days` on the calendar. */
export function upcoming(left: number, days: number): string {
  if (left <= 0) return "Due to leave";
  if (left < HOUR) return "Upcoming in less than 1 hour";
  const [n, unit] = left < 24 * HOUR ? [Math.floor(left / HOUR), "hour"] : [days, "day"];
  return `Upcoming in ${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** Over, and long enough ago to leave the list by itself. */
export function finished(s: Saved, now: number): boolean {
  const end = s.flight ? ms(arrival(s.flight).latest) : NaN;
  return now > (Number.isFinite(end) ? end : Date.parse(`${s.date}T00:00:00Z`) + 36 * HOUR) + 24 * HOUR;
}

export const toldOf = (f: Flight): Told => ({ phase: f.phase, delay: Math.max(0, delayMinutes(departure(f)) ?? 0), gate: f.from?.gate ?? null });

const ORDER: Phase[] = ["scheduled", "taxiing", "air", "landed", "arrived"];

/** What to send, if anything has happened since the owner was last told. Only the latest news, with what led to it. */
export function news(f: Flight, told: Told): { title: string; body: string } | null {
  const name = `${f.ident}${f.to ? ` to ${f.to.city || f.to.code}` : ""}`;
  const at = (iso: string | null, place: Flight["from"]) => (iso && place ? time(iso, place.tz) : null);
  const say = (...parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join(" ");
  if (f.phase === "cancelled") return told.phase === "cancelled" ? null : { title: `${name} is cancelled`, body: "Check with the airline about another flight." };

  const landing = at(f.on.latest, f.to);
  const spot = f.to && [f.to.terminal && `Terminal ${f.to.terminal}`, f.to.gate && `Gate ${f.to.gate}`].filter(Boolean).join(", ");
  if (ORDER.indexOf(f.phase) > ORDER.indexOf(told.phase)) {
    const left = told.phase === "scheduled" && f.out.happened && `It left the gate at ${at(f.out.latest, f.from)}.`;
    switch (f.phase) {
      case "taxiing":
        return { title: `${name} left the gate`, body: say(f.out.happened && `At ${at(f.out.latest, f.from)}.`, f.off.latest && `Take-off about ${at(f.off.latest, f.from)}.`) };
      case "air":
        return { title: `${name} took off`, body: say(f.off.happened && `At ${at(f.off.latest, f.from)}.`, left, landing && `Lands about ${landing}.`) };
      case "landed":
        return { title: `${name} landed`, body: say(landing && `At ${landing}.`, spot && `Going to ${spot}.`) };
      case "arrived":
        return { title: `${name} is at the gate`, body: say(f.in.happened && `Since ${at(f.in.latest, f.to)}.`, spot && `${spot}.`, f.baggage && `Baggage claim ${f.baggage}.`) };
    }
  }
  if (f.phase !== "scheduled" || told.phase !== "scheduled") return null;
  const { delay, gate } = toldOf(f);
  const leaves = at(departure(f).latest, f.from);
  const moved = gate && told.gate && gate !== told.gate ? `Gate changed from ${told.gate} to ${gate}.` : null;
  if (delay >= 15 && delay - told.delay >= 15) return { title: `${name} is delayed ${span(delay * MIN)}`, body: say(`Now leaves at ${leaves}.`, moved ?? (gate && `Gate ${gate}.`)) };
  if (told.delay >= 15 && told.delay - delay >= 15) return { title: `${name} is leaving earlier than expected`, body: say(`Now leaves at ${leaves}.`, moved) };
  if (moved) return { title: `${name} changed gate`, body: say(`Now Gate ${gate}, was ${told.gate}.`, `Leaves at ${leaves}.`) };
  return null;
}

/** What they've been told after that: small delay changes and new gates are kept back until they add up to news. */
export function nowTold(f: Flight, told: Told, sent: boolean): Told {
  const next = toldOf(f);
  return sent || next.phase !== told.phase ? next : { ...told, gate: told.gate ?? next.gate };
}
