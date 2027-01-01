import assert from "node:assert/strict";
import { test } from "node:test";
import type { Flight, Phase } from "./flight.ts";
import { daysUntil } from "./format.ts";
import { finished, fromOf, legsOn, localDay, news, nextCheck, nowTold, onDay, punctuality, toldOf, trackerLink, upcoming, type Saved } from "./saved.ts";
import { fromAero, type AeroFlight } from "./sources.ts";

const aero = (over: Partial<AeroFlight> = {}): Flight =>
  fromAero({
    ident: "UAL1450", ident_iata: "UA1450", operator: "UAL", fa_flight_id: "a",
    origin: { code_iata: "DCA", timezone: "America/New_York" }, destination: { code_iata: "IAH", timezone: "America/Chicago" },
    scheduled_out: "2027-01-05T11:00:00Z", estimated_out: "2027-01-05T11:00:00Z", scheduled_off: "2027-01-05T11:15:00Z", estimated_off: "2027-01-05T11:15:00Z",
    scheduled_on: "2027-01-05T14:35:00Z", estimated_on: "2027-01-05T14:35:00Z", scheduled_in: "2027-01-05T14:45:00Z", estimated_in: "2027-01-05T14:45:00Z",
    gate_origin: "D8", ...over,
  });
const out = { actual_out: "2027-01-05T11:02:00Z" };
const off = { ...out, actual_off: "2027-01-05T11:18:00Z", estimated_on: "2027-01-05T14:30:00Z" };
const on = { ...off, actual_on: "2027-01-05T14:29:00Z", gate_destination: "C30" };
const arrived = { ...on, actual_in: "2027-01-05T14:38:00Z", baggage_claim: "7" };

test("a saved flight is matched by its day at the departure airport", () => {
  const late = aero({ fa_flight_id: "late", scheduled_out: "2027-01-06T03:30:00Z" });
  assert.equal(localDay("2027-01-06T03:30:00Z", "America/New_York"), "2027-01-05");
  assert.equal(onDay([late], "2027-01-05"), late);
  assert.equal(onDay([late], "2027-01-06"), null);
  const first = aero({ fa_flight_id: "first", ...arrived });
  assert.equal(onDay([late, first], "2027-01-05"), late, "the leg that isn't over");
});

test("each step is news once, with what led to it", () => {
  let told = toldOf(aero());
  const step = (f: Flight) => {
    const n = news(f, told);
    told = nowTold(f, told, Boolean(n));
    return n && `${n.title}: ${n.body}`.replace(/\u202f/g, " ");
  };
  assert.equal(step(aero()), null);
  assert.equal(step(aero(out)), "UA1450 to Houston left the gate: At 6:02 AM. Take-off about 6:15 AM.");
  assert.equal(step(aero(off)), "UA1450 to Houston took off: At 6:18 AM. Lands about 8:30 AM.");
  assert.equal(step(aero(off)), null);
  assert.equal(step(aero(on)), "UA1450 to Houston landed: At 8:29 AM. Going to Gate C30.");
  assert.equal(step(aero(arrived)), "UA1450 to Houston is at the gate: Since 8:38 AM. Gate C30. Baggage claim 7.");
  assert.equal(step(aero(arrived)), null);
  told = toldOf(aero());
  assert.equal(step(aero(off)), "UA1450 to Houston took off: At 6:18 AM. It left the gate at 6:02 AM. Lands about 8:30 AM.");
});

test("delays, gates and cancellations", () => {
  const told = toldOf(aero());
  const delayed = (min: number, gate = "D8") => aero({ estimated_out: new Date(Date.parse("2027-01-05T11:00:00Z") + min * 60_000).toISOString(), gate_origin: gate });
  assert.equal(news(delayed(10), told), null);
  assert.match(news(delayed(40), told)!.title, /delayed 40 min/);
  assert.equal(news(delayed(50), toldOf(delayed(40))), null, "a bit more isn't news");
  assert.match(news(delayed(5), toldOf(delayed(40)))!.title, /earlier than expected/);
  assert.match(news(delayed(0, "D12"), told)!.body, /Now Gate D12, was D8/);
  assert.equal(news(aero(), toldOf(aero({ gate_origin: null }))), null, "a first gate isn't a change");
  assert.match(news(aero({ cancelled: true }), told)!.title, /cancelled/);
  assert.equal(news(aero({ cancelled: true }), toldOf(aero({ cancelled: true }))), null);
  // Creeping delays add up: what was told stays until something is sent.
  let t = told;
  for (const m of [6, 12]) t = nowTold(delayed(m), t, false);
  assert.match(news(delayed(18), t)!.title, /delayed 18 min/);
});

test("checks follow the flight, and stop", () => {
  const at = (iso: string) => Date.parse(iso);
  const wait = (f: Flight | null, checked: string, now = checked) => (nextCheck({ date: "2027-01-05", flight: f, checked: at(checked) }, at(now)) - at(checked)) / 60_000;
  assert.equal(wait(aero(), "2027-01-01T11:00:00Z"), 3 * 1440, "not until a day before");
  assert.equal(wait(aero(), "2027-01-05T09:00:00Z"), 30);
  assert.equal(wait(aero(), "2027-01-05T10:30:00Z"), 10);
  assert.equal(wait(aero(), "2027-01-05T11:05:00Z"), 5);
  assert.equal(wait(aero(off), "2027-01-05T11:20:00Z"), 60);
  assert.equal(wait(aero(off), "2027-01-05T14:26:00Z"), 5);
  assert.equal(wait(aero(arrived), "2027-01-05T14:40:00Z"), Infinity);
  assert.equal(nextCheck({ date: "2027-01-05", flight: null, checked: 0 }, at("2026-12-20T00:00:00Z")), at("2027-01-04T00:00:00Z"));
  assert.equal(nextCheck({ date: "2027-01-05", flight: null, checked: 0 }, at("2027-01-09T00:00:00Z")), Infinity);
  for (const phase of [out, off, on]) assert.equal(wait(aero(phase as Partial<AeroFlight>), "2027-01-05T14:00:00Z", "2027-01-07T00:00:00Z"), Infinity, "news that never comes");
  const s: Saved = { id: "", ident: "", icao: "", date: "2027-01-05", flight: aero(arrived), checked: 0, told: null };
  assert.equal(finished(s, at("2027-01-06T10:00:00Z")), false);
  assert.equal(finished(s, at("2027-01-06T15:00:00Z")), true);
  const phases: Phase[] = [aero(), aero(out), aero(off), aero(on), aero(arrived)].map((f) => f.phase);
  assert.deepEqual(phases, ["scheduled", "taxiing", "air", "landed", "arrived"]);
});

test("the countdown is in hours from a day before", () => {
  const H = 3_600_000;
  assert.equal(upcoming(50 * H, 3), "Upcoming in 3 days");
  assert.equal(upcoming(24 * H, 1), "Upcoming in 1 day");
  assert.equal(upcoming(24 * H - 1, 1), "Upcoming in 23 hours");
  assert.equal(upcoming(1.9 * H, 0), "Upcoming in 1 hour");
  assert.equal(upcoming(0.5 * H, 0), "Upcoming in less than 1 hour");
  assert.equal(upcoming(-1, 0), "Due to leave");
  // Days are the calendar's: late on Dec 31 in California, Feb 11 is 42 away.
  assert.equal(daysUntil("2027-02-12T03:10:00Z", "America/Los_Angeles", Date.parse("2027-01-01T04:18:00Z")), 42);
});

test("one number, several flights a day", () => {
  const leg = (from: string, to: string, out: string, over: Partial<AeroFlight> = {}) => aero({ fa_flight_id: from, origin: { code_iata: from, timezone: "America/Los_Angeles" }, destination: { code_iata: to, timezone: "America/Los_Angeles" }, scheduled_out: out, estimated_out: out, ...over });
  const day = [leg("LAS", "SJC", "2027-01-06T05:00:00Z"), leg("SNA", "LAS", "2027-01-06T03:10:00Z"), leg("SNA", "LAS", "2027-01-06T03:10:00Z")];
  assert.deepEqual(legsOn(day, "2027-01-05").map((f) => f.from!.code), ["SNA", "LAS"], "in order, each once");
  assert.equal(onDay(day, "2027-01-05", "LAS")!.to!.code, "SJC");
  assert.equal(onDay(day, "2027-01-05", "DEN"), null);
  const first = leg("SNA", "LAS", "2027-01-06T03:10:00Z", arrived);
  assert.equal(onDay([day[0], first], "2027-01-05", "SNA"), first, "it doesn't move on to the next one");
  assert.equal(fromOf({ flight: first }), "SNA");
  assert.equal(fromOf({ flight: first, from: "LAS" }), "LAS");
  assert.equal(trackerLink({ ident: "WN2166", date: "2027-01-05", flight: first, from: "LAS" }), "/?f=WN2166&d=2027-01-05&from=LAS");
});

test("punctuality is about leaving, then about arriving", () => {
  const moved = (min: number) => aero({ estimated_out: new Date(Date.parse("2027-01-05T11:00:00Z") + min * 60_000).toISOString() });
  assert.deepEqual([-20, -5, -4, 0, 14, 15].map((m) => punctuality(moved(m))!.is), ["early", "early", "ontime", "ontime", "ontime", "late"]);
  assert.equal(punctuality(moved(25))!.text, "25 min late");
  // Left 2 minutes late, but due in 12 minutes early.
  assert.equal(punctuality(aero({ ...off, estimated_in: "2027-01-05T14:33:00Z" }))!.text, "12 min early");
  assert.equal(punctuality(aero({ cancelled: true }))!.is, "cancelled");
  assert.equal(punctuality({ ...aero(), id: "plan-2027-01-05T11:00:00Z IAH" }), null, "only the timetable is known");
});
