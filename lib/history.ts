import { otherCode } from "./renamed.ts";

// Past performance by route, from the US Bureau of Transportation Statistics.
// scripts/build-history.mjs writes public/history: index.json, and one file per
// departure airport. Everything is counts, so any grouping can be added up.

/** Minutes late at the arrival gate; bucket i counts flights under EDGES[i] late, and not under the one before. The last has the rest. */
export const EDGES = [...Array.from({ length: 23 }, (_, i) => i * 5 - 15), 120, 180];

/** Cancelled, diverted, then the buckets. Zeros at the end are left off. */
export type Tally = number[];
/** By scheduled departure hour (local) and by month (1 to 12). Each covers every flight. */
export type Record12 = { h: Record<string, Tally>; m: Record<string, Tally> };
/** Destination, then airline (the one that sold the ticket). */
export type FromAirport = Record<string, Record<string, Record12>>;
export type HistoryIndex = {
  /** First and last month covered, "2025-11". */
  first: string;
  last: string;
  /** name, city, lat, lon, time zone */
  airports: Record<string, [string, string, number, number, string]>;
};

/** On time, as the US government counts it: under 15 minutes late. */
export const ON_TIME = 15;
/** Doors usually close this long before departure. */
export const DOORS = 15;

export const bucket = (late: number) => {
  const i = EDGES.findIndex((e) => late < e);
  return 2 + (i < 0 ? EDGES.length : i);
};

export function add(tallies: Tally[]): Tally {
  const sum: Tally = [];
  for (const t of tallies) t.forEach((n, i) => (sum[i] = (sum[i] ?? 0) + n));
  return Array.from(sum, (n) => n ?? 0);
}

export const flights = (t: Tally) => t.reduce((a, b) => a + b, 0);

/**
 * Share of all scheduled flights that arrived less than this many minutes late.
 * Cancelled and diverted ones didn't. Between two edges it takes the lower, so
 * it never promises too much.
 */
export function under(t: Tally, late: number): number {
  const all = flights(t);
  if (!all) return 0;
  let n = 0;
  EDGES.forEach((e, i) => {
    if (e <= late) n += t[i + 2] ?? 0;
  });
  return n / all;
}

/** Minutes late that this share of the flights that arrived stayed under, to the nearest 5 (null: over 3 hours). */
export function lateAt(t: Tally, share: number): number | null {
  const landed = t.slice(2);
  let left = flights(landed) * share;
  for (const [i, n] of landed.entries()) {
    if (n && left <= n) {
      if (i >= EDGES.length) return null;
      const low = i ? EDGES[i - 1] : EDGES[0] - 10;
      return Math.round((low + ((EDGES[i] - low) * left) / n) / 5) * 5 || 0;
    }
    left -= n;
  }
  return null;
}

/** An airport from a code or city as typed; or, when that could be several, their codes; or null. */
export function findAirport(typed: string, airports: HistoryIndex["airports"]): string | string[] | null {
  const s = typed.trim().toLowerCase();
  if (!s) return null;
  const code = s.toUpperCase();
  if (Object.hasOwn(airports, code)) return code;
  const other = otherCode(code);
  if (other && Object.hasOwn(airports, other)) return other;
  const all = Object.entries(airports);
  const plain = (x: string) => x.toLowerCase();
  let hits = all.filter(([, a]) => plain(a[1]) === s);
  if (!hits.length) hits = all.filter(([, a]) => plain(a[1]).startsWith(s) || (s.length > 3 && plain(a[0]).includes(s)));
  return hits.length === 0 ? null : hits.length === 1 ? hits[0][0] : hits.map(([c]) => c);
}

/** The months covered, oldest first, as [1..12, year]. */
export function months({ first, last }: Pick<HistoryIndex, "first" | "last">): [number, number][] {
  const out: [number, number][] = [];
  let [y, m] = first.split("-").map(Number);
  const [ly, lm] = last.split("-").map(Number);
  while (y < ly || (y === ly && m <= lm)) {
    out.push([m, y]);
    if (++m > 12) [m, y] = [1, y + 1];
  }
  return out;
}

export type Grade = "good" | "fair" | "poor";

/**
 * Where a share turns from good to fair to poor, in whole percent. For arriving
 * on time that's close to the best and worst quarter of US routes (81% and 72%
 * in 2025-26, with 75% for all flights). A missed connection costs more, so a
 * layover has to do better.
 */
export const CUTS = { onTime: [80, 70], layover: [90, 75] } as const;

/** Graded on the rounded figure, so the colour always agrees with the number shown. */
export function grade(share: number, [good, fair]: readonly [number, number]): Grade {
  const p = Math.round(share * 100);
  return p >= good ? "good" : p >= fair ? "fair" : "poor";
}

/** The same for figures where less is better, such as minutes late. Null is off the scale. */
export const gradeLow = (n: number | null, good: number, fair: number): Grade => (n === null || n > fair ? "poor" : n > good ? "fair" : "good");
