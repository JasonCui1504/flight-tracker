import data from "./airports.json" with { type: "json" };

// name, city, lat, lon, time zone, ICAO code, by IATA code. Server-only (it's a big table).
type Row = [string, string, number, number, string, string];
const AIRPORTS = data as unknown as Record<string, Row>;

export type Airport = { code: string; name: string; city: string; lat: number; lon: number; tz: string };

let byIcao: Map<string, string> | undefined;

/** Looks an airport up by IATA or ICAO code. */
export function airport(code: string | null | undefined): Airport | null {
  if (!code) return null;
  let iata = code.toUpperCase();
  if (!Object.hasOwn(AIRPORTS, iata)) {
    byIcao ??= new Map(Object.entries(AIRPORTS).map(([k, r]) => [r[5], k]));
    iata = byIcao.get(iata) ?? "";
  }
  const r = iata ? AIRPORTS[iata] : undefined;
  return r ? { code: iata, name: r[0], city: r[1], lat: r[2], lon: r[3], tz: r[4] } : null;
}
