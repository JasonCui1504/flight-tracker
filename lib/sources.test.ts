import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { livePosition } from "./sources.ts";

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
