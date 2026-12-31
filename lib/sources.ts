import { airlineByCode, type parseFlightNumber } from "./airlines.ts";
import { airport } from "./airports.ts";
import { noMoment, type Flight, type Moment, type Phase, type Place, type Position } from "./flight.ts";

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
    id: f.fa_flight_id,
    ident: f.ident_iata ?? f.ident,
    airline: airlineByCode(f.operator ?? "")?.name ?? "",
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

/** Recent flights with this number and those up to about two days ahead (one page: one billed query). */
export async function aeroFlights(icao: string, key: string): Promise<Flight[]> {
  const r = await get(`https://aeroapi.flightaware.com/aeroapi/flights/${encodeURIComponent(icao)}?max_pages=1`, { "x-apikey": key });
  if (r.status === 404) return [];
  if (r.status === 429) throw new SourceError("FlightAware is getting too many requests. Try again in a minute.");
  if (r.status === 401 || r.status === 403) throw new SourceError("FlightAware turned down the site's API key.");
  if (!r.ok) throw new SourceError("FlightAware isn't answering right now. Try again shortly.");
  const { flights = [] } = (await r.json()) as { flights?: AeroFlight[] };
  return flights.filter((f) => !f.position_only && f.origin).map(fromAero);
}

// ─── adsbdb: a flight number's usual route, free, no times ──────────────────

type DbAirport = { iata_code: string; icao_code: string; municipality: string; name: string; latitude: number; longitude: number };

function dbPlace(a: DbAirport): Place {
  const known = airport(a.iata_code) ?? airport(a.icao_code);
  return {
    code: a.iata_code || a.icao_code,
    city: known?.city || a.municipality,
    name: a.name,
    lat: a.latitude,
    lon: a.longitude,
    tz: known?.tz ?? "UTC",
    terminal: null,
    gate: null,
  };
}

export async function usualRoute(q: Query): Promise<Flight[]> {
  const r = await get(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(q.icao)}`);
  if (r.status === 404 || r.status === 400) return []; // unknown, or not a callsign it accepts
  if (!r.ok) throw new SourceError("Couldn't look that flight up right now. Try again shortly.");
  const { response } = (await r.json()) as {
    response?: { flightroute?: { callsign_icao?: string | null; airline?: { name?: string } | null; origin: DbAirport; destination: DbAirport } };
  };
  const route = response?.flightroute;
  if (!route) return [];
  return [
    {
      id: `route-${q.icao}`,
      ident: q.ident,
      airline: q.airline?.name ?? route.airline?.name ?? "",
      callsign: route.callsign_icao ?? q.icao,
      aircraft: null,
      phase: "unknown",
      diverted: false,
      from: dbPlace(route.origin),
      to: dbPlace(route.destination),
      out: noMoment,
      off: noMoment,
      on: noMoment,
      in: noMoment,
      baggage: null,
    },
  ];
}

// ─── ADS-B receivers: where the plane is this second, free ──────────────────

const RECEIVERS = ["https://opendata.adsb.fi/api/v2/callsign/", "https://api.adsb.lol/v2/callsign/"];

type AdsbAircraft = { flight?: string; lat?: number; lon?: number; alt_baro?: number | "ground"; gs?: number; track?: number; seen_pos?: number };

export function fromAdsb(list: AdsbAircraft[], callsign: string, now: number): Position | null {
  const a = list.find((x) => x.flight?.trim() === callsign && x.lat != null && x.lon != null && x.alt_baro !== "ground" && (x.seen_pos ?? 0) < 120);
  if (!a) return null;
  return {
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
