// Turns a receiver network's recording of an aircraft's day into the path of the flight it's on.

/** One row of a readsb trace: seconds, latitude, longitude, altitude or "ground", speed, track, flags, climb, details. */
type Row = [number, number, number, number | "ground" | null, number | null, number | null, number, number | null, { flight?: string } | null, ...unknown[]];
export type Trace = { timestamp: number; trace: Row[] };

export type LonLat = [number, number];
export type Track = {
  /** Where the plane was heard, in order. Between one stretch and the next, nobody heard it. */
  stretches: LonLat[][];
  /** Position reports it was made from. */
  reports: number;
  /** When the last one was, in ms. */
  until: number;
};

/** Silence longer than this is shown as a gap. */
export const GAP = 5 * 60_000;
const NEW_LEG = 2;

/** The current flight's path, or null if the recording doesn't have it. Later recordings carry on where earlier ones end. */
export function currentTrack(recordings: Trace[], callsign: string, now: number): Track | null {
  const points: { at: number; p: LonLat; ground: boolean; starts: boolean; flight?: string }[] = [];
  for (const { timestamp, trace } of recordings) {
    const after = points.at(-1)?.at ?? -Infinity;
    for (const [s, lat, lon, alt, , , flags, , more] of trace) {
      const at = (timestamp + s) * 1000;
      if (at > after && Number.isFinite(lat) && Number.isFinite(lon)) points.push({ at, p: [lon, lat], ground: alt === "ground", starts: Boolean(flags & NEW_LEG), flight: more?.flight?.trim() });
    }
  }
  // It took off at the last point on the ground, or where the network says a new flight began.
  const leg = points.slice(Math.max(0, points.findLastIndex((x) => x.ground || x.starts)));
  if (leg.length < 2 || now - leg.at(-1)!.at > 6 * 3_600_000) return null;
  const flight = leg.findLast((x) => x.flight)?.flight;
  if (flight !== undefined && flight !== callsign) return null;

  return draw(leg);
}

/** A path from its points in order. */
export function draw(leg: { at: number; p: LonLat }[]): Track {
  const stretches: LonLat[][] = [[]];
  leg.forEach(({ at, p }, i) => {
    if (i && at - leg[i - 1].at > GAP) stretches.push([]);
    stretches.at(-1)!.push(p);
  });
  return { stretches: stretches.map((s) => simplify(s, 0.004).map(([lon, lat]) => [+lon.toFixed(4), +lat.toFixed(4)])), reports: leg.length, until: leg.at(-1)!.at };
}

/** Drops points that are within `off` degrees (0.004 is about 400 m) of the line without them (Douglas–Peucker). */
export function simplify(points: LonLat[], off: number): LonLat[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const todo: [number, number][] = [[0, points.length - 1]];
  while (todo.length) {
    const [i, j] = todo.pop()!;
    const [ax, ay] = points[i];
    const squeeze = Math.cos((ay * Math.PI) / 180);
    const turn = (lon: number) => (((lon - ax + 540) % 360) - 180) * squeeze;
    const [bx, by] = [turn(points[j][0]), points[j][1] - ay];
    const length = bx * bx + by * by;
    let [far, at] = [off * off, -1];
    for (let k = i + 1; k < j; k++) {
      const [x, y] = [turn(points[k][0]), points[k][1] - ay];
      const t = length ? Math.max(0, Math.min(1, (x * bx + y * by) / length)) : 0;
      const d = (x - t * bx) ** 2 + (y - t * by) ** 2;
      if (d > far) [far, at] = [d, k];
    }
    if (at > 0) {
      keep[at] = 1;
      todo.push([i, at], [at, j]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Adds a live position to the end of a path. */
export function extend(track: Track | null, p: LonLat, at: number): Track {
  if (!track) return { stretches: [[p]], reports: 1, until: at };
  if (at <= track.until) return track;
  const last = track.stretches.at(-1)!;
  const stretches = at - track.until > GAP ? [...track.stretches, [p]] : [...track.stretches.slice(0, -1), [...last, p]];
  return { stretches, reports: track.reports + 1, until: at };
}
