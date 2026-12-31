import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFlightNumber } from "./airlines.ts";
import { airport } from "./airports.ts";
import { answerKeeps, arrival, delayMinutes, departure, estimatePosition, pickFlight, refreshDelay, type Flight } from "./flight.ts";
import { dayShift, shortDate, span, time } from "./format.ts";
import { fromAdsb, fromAero, type AeroFlight } from "./sources.ts";

const aero = (over: Partial<AeroFlight> = {}): AeroFlight => ({
  ident: "UAL1",
  ident_iata: "UA1",
  ident_icao: "UAL1",
  fa_flight_id: "UAL1-1",
  operator: "UAL",
  origin: { code: "KSFO", code_iata: "SFO", city: "San Francisco", timezone: "America/Los_Angeles" },
  destination: { code: "WSSS", code_iata: "SIN", city: "Singapore", timezone: "Asia/Singapore" },
  gate_origin: "G96",
  terminal_origin: "I",
  scheduled_out: "2026-01-10T06:55:00Z",
  estimated_out: "2026-01-10T07:35:00Z",
  scheduled_off: "2026-01-10T07:10:00Z",
  estimated_off: "2026-01-10T07:50:00Z",
  scheduled_on: "2026-01-10T23:20:00Z",
  estimated_on: "2026-01-10T23:40:00Z",
  scheduled_in: "2026-01-10T23:35:00Z",
  estimated_in: "2026-01-10T23:55:00Z",
  ...over,
});
const at = (iso: string) => Date.parse(iso);

test("flight numbers are read however they're typed", () => {
  const read = (s: string) => {
    const p = parseFlightNumber(s);
    return p && [p.ident, p.icao];
  };
  assert.deepEqual(read("UA1"), ["UA1", "UAL1"]);
  assert.deepEqual(read(" ua 0001 "), ["UA1", "UAL1"]);
  assert.deepEqual(read("UAL-1"), ["UA1", "UAL1"]);
  assert.deepEqual(read("United Airlines 1"), ["UA1", "UAL1"]);
  assert.deepEqual(read("b6 123"), ["B6123", "JBU123"]);
  assert.deepEqual(read("6E2134"), ["6E2134", "IGO2134"]);
  assert.deepEqual(read("U21234"), ["U21234", "EZY1234"]);
  assert.deepEqual(read("DAL123"), ["DL123", "DAL123"]);
  assert.deepEqual(read("ZX12"), ["ZX12", "ZX12"]);
  for (const bad of ["", "UA", "1234", "hello", "UA12345", "nowhere 12"]) assert.equal(read(bad), null, bad);
});

test("airports are found by either code", () => {
  assert.equal(airport("IST")?.tz, "Europe/Istanbul");
  assert.equal(airport("EDDB")?.code, "BER");
  assert.equal(airport("constructor"), null);
  assert.equal(airport(null), null);
});

test("a FlightAware flight becomes ours", () => {
  const f = fromAero(aero());
  assert.equal(f.phase, "scheduled");
  assert.equal(f.airline, "United");
  assert.equal(f.from?.gate, "G96");
  assert.equal(f.to?.gate, null);
  assert.equal(delayMinutes(departure(f)), 40);
  assert.equal(delayMinutes(arrival(f)), 20);
  assert.ok(f.to?.lat);
});

test("phases follow the actual times", () => {
  const phase = (o: Partial<AeroFlight>) => fromAero(aero(o)).phase;
  const t = "2026-01-10T08:00:00Z";
  assert.equal(phase({ actual_out: t }), "taxiing");
  assert.equal(phase({ actual_out: t, actual_off: t }), "air");
  assert.equal(phase({ actual_off: t, actual_on: t }), "landed");
  assert.equal(phase({ actual_on: t, actual_in: t }), "arrived");
  assert.equal(phase({ cancelled: true }), "cancelled");
});

test("without gate times, runway times stand in", () => {
  const f = fromAero(aero({ scheduled_out: null, estimated_out: null, scheduled_in: null, estimated_in: null }));
  assert.equal(departure(f).scheduled, "2026-01-10T07:10:00Z");
  assert.equal(arrival(f).latest, "2026-01-10T23:40:00Z");
});

test("the likeliest flight is picked", () => {
  const day = (id: string, out: string, inn: string, over: Partial<AeroFlight> = {}) =>
    fromAero(aero({ fa_flight_id: id, scheduled_out: out, estimated_out: out, scheduled_in: inn, estimated_in: inn, ...over }));
  const landed = day("landed", "2026-01-10T06:00:00Z", "2026-01-10T10:00:00Z", { actual_in: "2026-01-10T10:00:00Z" });
  const next = day("next", "2026-01-11T06:00:00Z", "2026-01-11T10:00:00Z");
  const flying = day("flying", "2026-01-10T05:00:00Z", "2026-01-10T14:00:00Z", { actual_off: "2026-01-10T05:10:00Z" });
  assert.equal(pickFlight([next, landed], at("2026-01-10T11:00:00Z"))?.id, "landed WSSS");
  assert.equal(pickFlight([next, landed], at("2026-01-11T03:00:00Z"))?.id, "next WSSS");
  assert.equal(pickFlight([next, landed, flying], at("2026-01-10T11:00:00Z"))?.id, "flying WSSS");
  assert.equal(pickFlight([], 0), null);
});

test("a flight whose landing was never reported isn't picked over today's", () => {
  const lost = fromAero(aero({ fa_flight_id: "lost", actual_out: "2026-01-10T07:35:00Z", actual_off: "2026-01-10T07:50:00Z" }));
  const today = fromAero(aero({ fa_flight_id: "today", scheduled_out: "2026-01-12T06:55:00Z", estimated_out: "2026-01-12T06:55:00Z", scheduled_in: "2026-01-12T23:35:00Z", estimated_in: "2026-01-12T23:35:00Z" }));
  assert.equal(pickFlight([today, lost], at("2026-01-10T20:00:00Z")), lost);
  assert.equal(pickFlight([today, lost], at("2026-01-12T05:00:00Z")), today);
});

test("quiet flights are asked about less often", () => {
  const f = fromAero(aero());
  const min = 60_000;
  assert.equal(refreshDelay(f, at("2026-01-08T00:00:00Z")), 180 * min);
  assert.equal(refreshDelay(f, at("2026-01-10T00:00:00Z")), 60 * min);
  assert.equal(refreshDelay(f, at("2026-01-10T06:00:00Z")), 15 * min);
  assert.equal(refreshDelay(f, at("2026-01-10T07:00:00Z")), 5 * min);
  const flying = fromAero(aero({ actual_off: "2026-01-10T07:50:00Z" }));
  assert.equal(refreshDelay(flying, at("2026-01-10T12:00:00Z")), 30 * min);
  assert.equal(refreshDelay(flying, at("2026-01-10T23:00:00Z")), 10 * min);
  const over = fromAero(aero({ actual_in: "2026-01-10T23:55:00Z" }));
  assert.equal(refreshDelay(over, at("2026-01-12T00:00:00Z")), Infinity);
  assert.equal(refreshDelay(fromAero(aero({ cancelled: true })), 0), Infinity);
  assert.equal(answerKeeps([over, flying], at("2026-01-10T23:00:00Z")), 10 * min);
  assert.equal(answerKeeps([], 0), 360 * min);
});

test("the estimated position follows the short way round, across the date line", () => {
  const f: Flight = fromAero(aero({ actual_out: "2026-01-10T07:35:00Z", actual_off: "2026-01-10T07:50:00Z" }));
  const start = estimatePosition(f, at("2026-01-10T07:50:00Z"))!;
  assert.ok(Math.abs(start.lat - 37.62) < 0.1 && Math.abs(start.lon + 122.38) < 0.1);
  assert.ok(start.heading! > 270, "leaves San Francisco to the north-west");
  const half = estimatePosition(f, at("2026-01-10T15:45:00Z"))!;
  assert.ok(half.lat > 35 && half.lon > 140, JSON.stringify(half));
  assert.equal(estimatePosition(fromAero(aero()), 0), null);
});

test("live positions ignore other, parked and lost aircraft", () => {
  const now = at("2026-01-10T12:00:00Z");
  const a = { flight: "UAL1    ", lat: 40, lon: -140, alt_baro: 34000, gs: 480.2, track: 281, seen_pos: 5 };
  assert.deepEqual(fromAdsb([{ ...a, flight: "UAL11" }, a], "UAL1", now), { lat: 40, lon: -140, heading: 281, altitude: 34000, speed: 480.2, at: "2026-01-10T11:59:55.000Z" });
  assert.equal(fromAdsb([{ ...a, alt_baro: "ground" }], "UAL1", now), null);
  assert.equal(fromAdsb([{ ...a, seen_pos: 900 }], "UAL1", now), null);
});

test("dates and times are each airport's own", () => {
  const [out, inn] = ["2026-01-10T06:55:00Z", "2026-01-10T23:35:00Z"];
  assert.match(time(out, "America/Los_Angeles"), /^10:55\sPM$/);
  assert.equal(dayShift(out, "America/Los_Angeles", inn, "Asia/Singapore"), 2);
  assert.equal(shortDate(out, "America/Los_Angeles", at("2026-01-10T07:30:00Z")), "Today");
  assert.equal(shortDate(out, "America/Los_Angeles", at("2026-01-10T09:00:00Z")), "Yesterday");
  assert.equal(span(40 * 60_000), "40 min");
  assert.equal(span(134 * 60_000), "2h 14m");
});
