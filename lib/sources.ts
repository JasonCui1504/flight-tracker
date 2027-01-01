import { airlineByCode, type parseFlightNumber } from "./airlines.ts";
import { airport } from "./airports.ts";
import { noMoment, type Flight, type Moment, type Phase, type Place, type Position } from "./flight.ts";
import { currentTrack, draw, type Trace, type Track } from "./track.ts";

type Query = NonNullable<ReturnType<typeof parseFlightNumber>>;

/** A failure whose message can be shown to the visitor. */
export class SourceError extends Error {}

const get = (url: string, headers: Record<string, string> = {}) =>
  fetch(url, { headers: { accept: "application/json", ...headers }, cache: "no-store", signal: AbortSignal.timeout(10_000) });

// ─── FlightAware AeroAPI: times, delays, gates ──────────────────────────────

type AeroAirport = { code?: string | null; code_iata?: string | null; code_icao?: string | null; name?: string | null; city?: string | null; timezone?: string | null };
type Stage = "out" | "off" | "on" | "in";
export type AeroFlight = {
  ident: string;
  ident_iata?: string | null;
  ident_icao?: string | null;
  atc_ident?: string | null;
  fa_flight_id: string;
  operator?: string | null;
  aircraft_type?: string | null;
  cancelled?: boolean;
  diverted?: boolean;
  position_only?: boolean;
  origin?: AeroAirport | null;
  destination?: AeroAirport | null;
  gate_origin?: string | null;
  gate_destination?: string | null;
  terminal_origin?: string | null;
  terminal_destination?: string | null;
  baggage_claim?: string | null;
} & { [K in `${"scheduled" | "estimated" | "actual"}_${Stage}`]?: string | null };

function place(a: AeroAirport | null | undefined, terminal?: string | null, gate?: string | null): Place | null {
  if (!a) return null;
  const known = airport(a.code_iata) ?? airport(a.code_icao) ?? airport(a.code);
  return {
    code: a.code_iata ?? known?.code ?? a.code ?? "?",
    city: a.city ?? known?.city ?? "",
    name: a.name ?? known?.name ?? "",
    lat: known?.lat ?? null,
    lon: known?.lon ?? null,
    tz: a.timezone ?? known?.tz ?? "UTC",
    terminal: terminal || null,
    gate: gate || null,
  };
}

export function fromAero(f: AeroFlight): Flight {
  const moment = (s: Stage): Moment => {
    const scheduled = f[`scheduled_${s}`] ?? null;
    const actual = f[`actual_${s}`] ?? null;
    return { scheduled, latest: actual ?? f[`estimated_${s}`] ?? scheduled, happened: actual != null };
  };
  const [out, off, on, in_] = (["out", "off", "on", "in"] as const).map(moment);
  const phase: Phase = f.cancelled
    ? "cancelled"
    : in_.happened
      ? "arrived"
      : on.happened
        ? "landed"
        : off.happened
          ? "air"
          : out.happened
            ? "taxiing"
            : "scheduled";
  return {
    id: [f.fa_flight_id, f.destination?.code].join(" "), // a diverted flight comes twice, under one id
    ident: f.ident_iata ?? f.ident,
    airline: airlineByCode(f.operator ?? "")?.name ?? "",
    operatedAs: null,
    callsign: f.atc_ident ?? f.ident_icao ?? f.ident,
    aircraft: f.aircraft_type ?? null,
    phase,
    diverted: Boolean(f.diverted),
    from: place(f.origin, f.terminal_origin, f.gate_origin),
    to: place(f.destination, f.terminal_destination, f.gate_destination),
    out,
    off,
    on,
    in: in_,
    baggage: f.baggage_claim || null,
  };
}

/**
 * Flights with this number from the past two days to two days ahead. Billed per
 * 15 flights; only a number flown more than about four times a day needs a
 * second page. Without ident_type, FlightAware may take the number for an
 * aircraft's registration.
 */
export async function aeroFlights(q: Pick<Query, "ident" | "icao" | "airline">, key: string, now = Date.now()): Promise<Flight[]> {
  const start = new Date(now - 48 * 3_600_000).toISOString().slice(0, 19) + "Z";
  const r = await get(`https://aeroapi.flightaware.com/aeroapi/flights/${encodeURIComponent(q.icao)}?ident_type=designator&start=${start}&max_pages=2`, { "x-apikey": key });
  if (r.status === 404) return [];
  if (r.status === 429) throw new SourceError("FlightAware is getting too many requests. Try again in a minute.");
  if (r.status === 401 || r.status === 403) throw new SourceError("FlightAware turned down the site's API key.");
  if (!r.ok) throw new SourceError("FlightAware isn't answering right now. Try again shortly.");
  const { flights = [] } = (await r.json()) as { flights?: AeroFlight[] };
  return flights
    .filter((f) => !f.position_only && f.origin)
    .map((f) => {
      const flight = fromAero(f);
      if ([f.ident, f.ident_icao, f.ident_iata].some((x) => x === q.icao || x === q.ident)) return { ...flight, ident: q.ident };
      // Sold under this number, flown under another: keep the number that was asked for.
      return { ...flight, ident: q.ident, airline: q.airline?.name ?? "", operatedAs: [flight.ident, flight.airline].filter(Boolean).join(" ") };
    });
}

type Timetable = { scheduled?: { ident: string; ident_icao?: string | null; ident_iata?: string | null; actual_ident?: string | null; actual_ident_iata?: string | null; aircraft_type?: string | null; scheduled_out: string; scheduled_in: string; origin: string; origin_icao?: string | null; origin_iata?: string | null; destination: string; destination_icao?: string | null; destination_iata?: string | null }[] };

/** The flights planned under this number around this day (a second page, and a second $0.02, only past 15). */
export async function aeroSchedule(q: Pick<Query, "ident" | "icao" | "airline">, date: string, key: string): Promise<Flight[]> {
  const day = (n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  // The day at the airport can start 14 hours before, and end 12 after, the day in UTC.
  const query = new URLSearchParams({ airline: q.icao.slice(0, 3), flight_number: q.icao.slice(3).replace(/\D/g, ""), include_codeshares: "true", max_pages: "2" });
  const r = await get(`https://aeroapi.flightaware.com/aeroapi/schedules/${day(-1)}/${day(2)}?${query}`, { "x-apikey": key });
  if (!r.ok) throw new Error(`schedules ${r.status}`);
  const { scheduled = [] } = (await r.json()) as Timetable;
  return scheduled.map((s) => ({
    ...fromAero({
      ident: s.ident,
      ident_iata: s.ident_iata,
      ident_icao: s.ident_icao,
      fa_flight_id: `plan-${s.scheduled_out}`,
      aircraft_type: s.aircraft_type,
      origin: { code: s.origin, code_iata: s.origin_iata, code_icao: s.origin_icao },
      destination: { code: s.destination, code_iata: s.destination_iata, code_icao: s.destination_icao },
      scheduled_out: s.scheduled_out,
      scheduled_in: s.scheduled_in,
    }),
    ident: q.ident,
    airline: q.airline?.name ?? "",
    operatedAs: s.actual_ident && s.actual_ident !== s.ident ? (s.actual_ident_iata ?? s.actual_ident) : null,
  }));
}

/** A flight's recorded path. Billed once per call, however long the path is. Null: FlightAware has none. */
export async function aeroTrack(id: string, key: string): Promise<Track | null> {
  const r = await get(`https://aeroapi.flightaware.com/aeroapi/flights/${encodeURIComponent(id)}/track`, { "x-apikey": key });
  if (r.status === 404 || r.status === 400) return null;
  if (!r.ok) throw new Error(`track ${r.status}`);
  const { positions } = (await r.json()) as { positions?: ({ latitude: number; longitude: number; timestamp: string } | null)[] };
  const points = (positions ?? []).filter((p) => p !== null).map((p) => ({ at: Date.parse(p.timestamp), p: [p.longitude, p.latitude] as [number, number] }));
  return points.length > 1 ? draw(points.sort((a, b) => a.at - b.at)) : null;
}

// ─── ADS-B receivers: where the plane is this second, free ──────────────────

const RECEIVERS = ["https://opendata.adsb.fi/api/v2/callsign/", "https://api.adsb.lol/v2/callsign/"];

type AdsbAircraft = { hex?: string; flight?: string; lat?: number; lon?: number; alt_baro?: number | "ground"; gs?: number; track?: number; seen_pos?: number };

export function fromAdsb(list: AdsbAircraft[], callsign: string, now: number): Position | null {
  const a = list.find((x) => x.flight?.trim() === callsign && x.lat != null && x.lon != null && x.alt_baro !== "ground" && (x.seen_pos ?? 0) < 120);
  if (!a) return null;
  return {
    ...(a.hex && /^[0-9a-f]{6}$/i.test(a.hex) && { hex: a.hex }),
    lat: a.lat!,
    lon: a.lon!,
    heading: a.track ?? null,
    altitude: typeof a.alt_baro === "number" ? a.alt_baro : null,
    speed: a.gs ?? null,
    at: new Date(now - (a.seen_pos ?? 0) * 1000).toISOString(),
  };
}

/** Asks each receiver network in turn. Null: nobody hears it. Throws if it wasn't found but not everyone could be asked. */
export async function livePosition(callsign: string): Promise<Position | null> {
  let missed = false;
  for (const base of RECEIVERS) {
    try {
      let r = await get(base + encodeURIComponent(callsign));
      if (r.status === 429) {
        // The limit is one request a second, shared by everyone on this server.
        await new Promise((done) => setTimeout(done, 1100 + Math.random() * 900));
        r = await get(base + encodeURIComponent(callsign));
      }
      if (!r.ok) throw new Error(`${r.status}`);
      const body = (await r.json()) as { ac?: AdsbAircraft[]; aircraft?: AdsbAircraft[] };
      const p = fromAdsb(body.ac ?? body.aircraft ?? [], callsign, Date.now());
      if (p) return p;
    } catch (e) {
      console.warn(`${base}${callsign}:`, e);
      missed = true; // Try the next network.
    }
  }
  if (missed) throw new SourceError("Live positions aren't available right now.");
  return null;
}

/**
 * The path flown so far, as adsb.lol recorded it: free, but with a daily limit
 * shared by everyone on this server's address, so it's often refused. The full
 * recording runs some minutes behind; the recent one has the end.
 */
export async function recordedTrack(hex: string, callsign: string): Promise<Track | null> {
  const [full, recent] = await Promise.all(
    ["full", "recent"].map(async (which) => {
      const r = await get(`https://api.adsb.lol/1/trace/${which}/${hex.toLowerCase()}`).catch(() => null);
      return r?.ok ? ((await r.json().catch(() => null)) as Trace | null) : null;
    }),
  );
  if (!full?.trace) return null; // the recent end alone would start mid-air
  return currentTrack(recent?.trace ? [full, recent] : [full], callsign, Date.now());
}

/**
 * What can be told without FlightAware: that the plane is in the air, and where.
 * No route: the free lists of routes by flight number are too often out of date,
 * and the wrong route can look right on the map.
 */
export async function freeDetails(q: Query): Promise<Flight[]> {
  if (!(await livePosition(q.icao))) return [];
  return [
    {
      id: `free-${q.icao}`,
      ident: q.ident,
      airline: q.airline?.name ?? "",
      operatedAs: null,
      callsign: q.icao,
      aircraft: null,
      phase: "unknown",
      diverted: false,
      from: null,
      to: null,
      out: noMoment,
      off: noMoment,
      on: noMoment,
      in: noMoment,
      baggage: null,
    },
  ];
}
