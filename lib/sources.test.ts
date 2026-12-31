import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { parseFlightNumber } from "./airlines.ts";
import { aeroFlights, freeDetails, livePosition } from "./sources.ts";

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});
/** Answers each request in order: a status to fail with, or a list of aircraft. */
const answers = (...list: (number | object[])[]) => {
  globalThis.fetch = async () => {
    const a = list.shift();
    return typeof a === "number" ? new Response("", { status: a }) : Response.json({ ac: a });
  };
};
const plane = { flight: "UAL1    ", lat: 40, lon: -140, alt_baro: 34000, seen_pos: 1 };

test("being told to slow down is retried, not taken as 'not flying'", async () => {
  answers(429, [plane]);
  assert.equal((await livePosition("UAL1"))?.lat, 40);
});

test("the second network is asked when the first doesn't hear the plane", async () => {
  answers([], [plane]);
  assert.equal((await livePosition("UAL1"))?.lon, -140);
});

test("'nobody hears it' is only said when everyone answered", async () => {
  answers([], []);
  assert.equal(await livePosition("UAL1"), null);
  answers(500, []);
  await assert.rejects(livePosition("UAL1"));
});

test("FlightAware is asked for a flight number, not a registration, and codeshares keep the number asked for", async () => {
  let asked = "";
  const leg = (over: object) => ({ ident: "SKW5432", ident_icao: "SKW5432", ident_iata: "OO5432", operator: "SKW", fa_flight_id: "x", origin: { code_iata: "DEN" }, destination: { code_iata: "ASE" }, ...over });
  globalThis.fetch = async (url) => {
    asked = String(url);
    return Response.json({ flights: [leg({}), leg({ ident: "UAL5432", ident_icao: "UAL5432", ident_iata: "UA5432", operator: "UAL" })] });
  };
  const flights = await aeroFlights(parseFlightNumber("UA5432")!, "k", Date.parse("2026-01-10T00:00:00Z"));
  assert.match(asked, /flights\/UAL5432\?ident_type=designator&start=2026-01-08T00:00:00Z/);
  assert.deepEqual(flights.map((f) => [f.ident, f.operatedAs]), [["UA5432", "OO5432 SkyWest"], ["UA5432", null]]);
});

test("without FlightAware, a plane in the air is shown without guessing its route", async () => {
  const q = parseFlightNumber("AA591")!;
  const asked: string[] = [];
  const world = (ac: object[]) => {
    globalThis.fetch = async (url) => {
      asked.push(new URL(String(url)).host);
      return Response.json({ ac });
    };
  };
  world([{ flight: "AAL591  ", lat: 39, lon: -98.2, track: 102, alt_baro: 37000, seen_pos: 1 }]);
  const [f] = await freeDetails(q);
  assert.deepEqual([f.ident, f.callsign, f.from, f.to], ["AA591", "AAL591", null, null]);
  world([]);
  assert.deepEqual(await freeDetails(q), []);
  assert.ok(!asked.includes("api.adsbdb.com"));
});
