import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { aeroTrack, recordedTrack } from "./sources.ts";
import { currentTrack, extend, simplify, type LonLat, type Trace } from "./track.ts";

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});
const T0 = 1_760_000_000;
const row = (s: number, lat: number, lon: number, alt: number | "ground", flags = 0, flight?: string): Trace["trace"][number] => [s, lat, lon, alt, 400, 90, flags, 0, flight ? { flight: `${flight}  ` } : null];
const day: Trace = {
  timestamp: T0,
  trace: [row(0, 30, -90, 30000, 0, "UAL1"), row(600, 33, -84, "ground"), row(4000, 33, -84, "ground", 3), row(4100, 33.1, -84.1, 900, 0, "UAL2"), row(4160, 34, -85, 9000), row(4220, 34.2, -86, 20000)],
};

test("the path is this flight's only, from where it left the ground", () => {
  const t = currentTrack([day], "UAL2", (T0 + 4300) * 1000)!;
  assert.equal(t.reports, 4);
  assert.deepEqual(t.stretches[0][0], [-84, 33]);
  assert.equal(currentTrack([day], "UAL1", (T0 + 4300) * 1000), null, "an earlier flight by the same plane");
  assert.equal(currentTrack([day], "UAL2", (T0 + 90_000) * 1000), null, "long over");
});

test("a later recording carries on, and silence is a gap, not a line", () => {
  const recent: Trace = { timestamp: T0 + 4200, trace: [row(0, 0, 0, 1), row(20, 0, 0, 1), row(2000, 35, -90, 35000), row(2060, 35.1, -91, 35000)] };
  const t = currentTrack([day, recent], "UAL2", (T0 + 6400) * 1000)!;
  assert.deepEqual(t.stretches.map((s) => s.length), [3, 2]);
  assert.equal(t.reports, 6, "what both have counts once");
  assert.deepEqual(t.stretches[1], [[-90, 35], [-91, 35.1]]);
});

test("live positions extend the path in order", () => {
  let t = extend(null, [0, 0], 1000);
  t = extend(t, [1, 0], 16_000);
  t = extend(t, [9, 9], 9000);
  assert.deepEqual([t.stretches, t.reports], [[[[0, 0], [1, 0]]], 2]);
  assert.equal(extend(t, [5, 0], 16_000 + 6 * 60_000).stretches.length, 2);
});

test("simplifying keeps the turns, also over the date line", () => {
  const straight: LonLat[] = Array.from({ length: 50 }, (_, i) => [i / 10, 10]);
  assert.equal(simplify(straight, 0.004).length, 2);
  assert.deepEqual(simplify([[0, 0], [1, 0], [2, 1], [3, 1]], 0.004).length, 4);
  assert.deepEqual(simplify([[179, 0], [180, 0], [-179, 0], [-178, 0]], 0.004), [[179, 0], [-178, 0]]);
});

test("a refused recording is no path, and FlightAware's is read in time order", async () => {
  globalThis.fetch = async () => new Response("", { status: 429 });
  assert.equal(await recordedTrack("a1b2c3", "UAL2"), null);
  globalThis.fetch = async () => Response.json({ positions: [{ latitude: 2, longitude: 2, timestamp: "2026-01-01T00:02:00Z" }, null, { latitude: 1, longitude: 1.5, timestamp: "2026-01-01T00:01:00Z" }] });
  assert.deepEqual((await aeroTrack("x", "k"))!.stretches, [[[1.5, 1], [2, 2]]]);
});
