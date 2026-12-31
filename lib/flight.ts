// The shape the page works with, and the pure logic on it (used by server and browser).

export type Place = {
  code: string;
  city: string;
  name: string;
  lat: number | null;
  lon: number | null;
  tz: string;
  terminal: string | null;
  gate: string | null;
};

/** One moment of a flight: what was planned, and the latest known time (estimated, or actual once `happened`). */
export type Moment = { scheduled: string | null; latest: string | null; happened: boolean };

export type Phase = "scheduled" | "taxiing" | "air" | "landed" | "arrived" | "cancelled" | "unknown";

export type Flight = {
  id: string;
  ident: string;
  airline: string;
  /** The number it really flies under, when that's another airline's (a regional partner or codeshare). */
  operatedAs: string | null;
  /** What the crew broadcasts, for finding the aircraft on ADS-B. */
  callsign: string;
  aircraft: string | null;
  phase: Phase;
  diverted: boolean;
  from: Place | null;
  to: Place | null;
  /** Leaving the gate, take-off, landing, reaching the gate. */
  out: Moment;
  off: Moment;
  on: Moment;
  in: Moment;
  baggage: string | null;
};

export type FlightReply = {
  flights: Flight[];
  /** "full": times and gates from FlightAware. "basic": just the live position, from free sources. */
  level: "full" | "basic";
  /** Full details exist but need the access code. */
  locked: boolean;
  /** Asked with the view code, which only covers the owner's saved flights. */
  viewer?: boolean;
  /** How old the answer is, in milliseconds: it may be a shared one. */
  age: number;
  /** Dollars of FlightAware used this month, as of this answer, and where the site stops. Full answers only. */
  spending?: { used: number; limit: number };
  /** Why full details are switched off for now, when they are. */
  paused?: string;
};

export type Position = {
  /** The aircraft's own radio address, when it was heard. */
  hex?: string; lat: number; lon: number; heading: number | null; altitude: number | null; speed: number | null; at: string };

export const noMoment: Moment = { scheduled: null, latest: null, happened: false };

const ms = (iso: string | null) => (iso ? Date.parse(iso) : NaN);
const MIN = 60_000;
const HOUR = 60 * MIN;

/** Departure to show: the gate time, or take-off when the gate time isn't known. */
export const departure = (f: Flight) => (f.out.latest ? f.out : f.off);
/** Arrival to show: the gate time, or landing when the gate time isn't known. */
export const arrival = (f: Flight) => (f.in.latest ? f.in : f.on);

/** Minutes late (negative: early), or null when it can't be told. */
export function delayMinutes(m: Moment): number | null {
  const d = (ms(m.latest) - ms(m.scheduled)) / MIN;
  return Number.isFinite(d) ? Math.round(d) : null;
}

/**
 * The flight someone most likely means: the one in progress, or the closest to
 * now before or after. Now and then a landing is never reported, so a flight
 * only counts as in progress until a few hours after it was due.
 */
export function pickFlight(flights: Flight[], now: number): Flight | null {
  const distance = (f: Flight) => {
    const start = ms(departure(f).latest);
    const end = ms(arrival(f).latest);
    if ((f.phase === "air" || f.phase === "taxiing") && !(now > end + 3 * HOUR)) return -1;
    if (f.phase === "cancelled" && now < end) return Math.abs(start - now) + HOUR; // a replacement flight comes first
    if (now < start) return start - now;
    if (now > end) return now - end;
    return Number.isFinite(start) ? 0 : Infinity;
  };
  return flights.reduce<Flight | null>((best, f) => (!best || distance(f) < distance(best) ? f : best), null);
}

/**
 * How old an answer about this flight can get before it's worth asking
 * FlightAware again (Infinity: it's over). Each ask costs money, so it's only
 * often when something is about to happen.
 */
export function refreshDelay(f: Flight, now: number): number {
  if (f.phase === "cancelled" || f.phase === "unknown") return Infinity;
  if (f.phase === "arrived") return now - ms(f.in.latest) < HOUR ? 15 * MIN : Infinity; // baggage claim
  if (f.phase === "landed") return now - ms(f.on.latest) < HOUR ? 5 * MIN : Infinity;
  if ((f.phase === "air" || f.phase === "taxiing") && now > ms(arrival(f).latest) + 3 * HOUR) return Infinity; // its landing was never reported
  if (f.phase === "air") return ms(f.on.latest) - now > HOUR ? 30 * MIN : 10 * MIN;
  if (f.phase === "taxiing") return 10 * MIN;
  const left = ms(departure(f).latest) - now;
  if (left < -12 * HOUR) return Infinity; // never heard of again
  return left > 24 * HOUR ? 3 * HOUR : left > 3 * HOUR ? HOUR : left > HOUR ? 15 * MIN : 5 * MIN;
}

/** The same for a whole answer: as soon as any of its flights is due another look. Unknown numbers keep for a while. */
export const answerKeeps = (flights: Flight[], now: number) => Math.min(6 * HOUR, ...flights.map((f) => refreshDelay(f, now)));

const rad = Math.PI / 180;

/** Where the plane should be by the clock, on the shortest path, for when no receiver can hear it (oceans). */
export function estimatePosition(f: Flight, now: number): Position | null {
  const { from, to } = f;
  const start = ms(f.off.latest);
  const end = ms(f.on.latest);
  if (f.phase !== "air" || from?.lat == null || from.lon == null || to?.lat == null || to.lon == null || !(end > start)) return null;
  const t = Math.min(0.995, Math.max(0, (now - start) / (end - start)));
  const xyz = (lat: number, lon: number) => [Math.cos(lat * rad) * Math.cos(lon * rad), Math.cos(lat * rad) * Math.sin(lon * rad), Math.sin(lat * rad)];
  const a = xyz(from.lat, from.lon);
  const b = xyz(to.lat, to.lon);
  const angle = Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  if (angle < 1e-6) return null;
  const at = (u: number) => {
    const p = a.map((v, i) => (Math.sin((1 - u) * angle) * v + Math.sin(u * angle) * b[i]) / Math.sin(angle));
    return { lat: Math.asin(Math.min(1, Math.max(-1, p[2]))) / rad, lon: Math.atan2(p[1], p[0]) / rad };
  };
  const p = at(t);
  return { ...p, heading: bearing(p, at(t + 0.004)), altitude: null, speed: null, at: new Date(now).toISOString() };
}

export function bearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLon = (b.lon - a.lon) * rad;
  const y = Math.sin(dLon) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos(dLon);
  return (Math.atan2(y, x) / rad + 360) % 360;
}
