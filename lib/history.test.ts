import assert from "node:assert/strict";
import { test } from "node:test";
import { airport } from "./airports.ts";
import { add, bucket, CUTS, EDGES, findAirport, flights, grade, gradeLow, lateAt, months, ON_TIME, type Tally, under } from "./history.ts";

const tally = (late: number[], cancelled = 0, diverted = 0): Tally => {
  const t: Tally = [cancelled, diverted];
  for (const l of late) t[bucket(l)] = (t[bucket(l)] ?? 0) + 1;
  return Array.from(t, (n) => n ?? 0);
};

test("on time is under 15 minutes late, of every flight scheduled", () => {
  assert.equal(under(tally([-20, 0, 14, 15]), ON_TIME), 0.75);
  assert.equal(under(tally([0, 0], 1, 1), ON_TIME), 0.5, "cancelled and diverted flights weren't");
  assert.equal(under([], ON_TIME), 0);
});

test("a connection's spare time counts from the lower edge", () => {
  const t = tally([24, 25, 29, 300]);
  assert.equal(under(t, 25), 0.25);
  assert.equal(under(t, 28), 0.25, "never more than the records can show");
  assert.equal(under(t, 30), 0.75);
  assert.equal(under(t, -5), 0);
});

test("every delay lands in one bucket", () => {
  assert.equal(bucket(-90), 2);
  assert.equal(bucket(179), 1 + EDGES.length);
  assert.equal(bucket(180), 2 + EDGES.length);
  assert.equal(flights(tally([-90, -15, 0, 95, 120, 180, 2000], 2)), 9);
});

test("typical and bad days", () => {
  const t = tally([...Array(50).fill(-12), ...Array(40).fill(7), ...Array(10).fill(500)], 30);
  assert.equal(lateAt(t, 0.5), -10);
  assert.equal(lateAt(t, 0.9), 10);
  assert.equal(lateAt(t, 0.95), null);
});

test("tallies of different lengths add up", () => {
  assert.deepEqual(add([[1], [0, 2, 3], []]), [1, 2, 3]);
});

test("airports by code, city or name", () => {
  const airports = {
    DCA: ["Ronald Reagan Washington National Airport", "Washington", 0, 0, ""],
    IAD: ["Washington Dulles International Airport", "Washington", 0, 0, ""],
    IAH: ["George Bush Intercontinental Houston Airport", "Houston", 0, 0, ""],
    BOS: ["Logan International Airport", "Boston", 0, 0, ""],
  } as Record<string, [string, string, number, number, string]>;
  assert.equal(findAirport(" dca ", airports), "DCA");
  assert.equal(findAirport("boston", airports), "BOS");
  assert.equal(findAirport("Dulles", airports), "IAD");
  assert.deepEqual(findAirport("Washington", airports), ["DCA", "IAD"]);
  assert.equal(findAirport("PUJ", airports), null);
  assert.equal(findAirport("", airports), null);
  assert.equal(findAirport("DJT", { ...airports, PBI: ["", "West Palm Beach", 0, 0, ""] }), "PBI", "a changed code still works");
});

test("the months covered run across a new year", () => {
  const m = months({ first: "2025-11", last: "2026-10" });
  assert.equal(m.length, 12);
  assert.deepEqual([m[0], m[2], m[11]], [[11, 2025], [1, 2026], [10, 2026]]);
});

test("an airport is found by its old code too", () => {
  assert.equal(airport("DJT")?.city, "West Palm Beach");
  assert.deepEqual([airport("PBI")?.city, airport("PBI")?.code, airport("KPBI")?.code], ["West Palm Beach", "PBI", "PBI"]);
  assert.equal(airport("KJFK")?.code, "JFK");
  assert.equal(airport("QQQ"), null);
});

test("grades agree with the rounded figure", () => {
  assert.deepEqual([0.796, 0.794, 0.695, 0.694].map((x) => grade(x, CUTS.onTime)), ["good", "fair", "fair", "poor"]);
  assert.deepEqual([0.9, 0.82, 0.7].map((x) => grade(x, CUTS.layover)), ["good", "fair", "poor"]);
  assert.deepEqual([-10, 35, 40, 60, 65, null].map((x) => gradeLow(x, 35, 60)), ["good", "good", "fair", "fair", "poor", "poor"]);
});
