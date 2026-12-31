import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { checkBudget, monthStart, PausedError, STOP_AT } from "./budget.ts";

const real = globalThis.fetch;
mock.method(console, "error", () => {});
afterEach(() => {
  globalThis.fetch = real;
});
const usage = (body: unknown, status = 200) => {
  const asked: string[] = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    return Response.json(body, { status });
  };
  return asked;
};

test("spending is allowed below the stop, and counts the whole account this month", async () => {
  const asked = usage({ total_cost: 1.25 });
  assert.equal(await checkBudget("k", Date.parse("2026-03-15T00:00:00Z")), 1.25);
  assert.match(asked[0], /start=2026-03-01&all_keys=true$/);
});

test("spending stops at the limit", async () => {
  usage({ total_cost: STOP_AT - 0.005 });
  await checkBudget("k");
  for (const total_cost of [STOP_AT, 4.9, 60]) {
    usage({ total_cost });
    await assert.rejects(checkBudget("k"), PausedError);
  }
});

test("when the figure can't be read, nothing is spent", async () => {
  for (const [body, status] of [[{}, 500], [{}, 200], [{ total_cost: "0" }, 200], [{ total_cost: null }, 200], [{}, 401], [{}, 429]] as const) {
    usage(body, status);
    await assert.rejects(checkBudget("k"), PausedError);
  }
  globalThis.fetch = async () => {
    throw new TypeError("offline");
  };
  await assert.rejects(checkBudget("k"), PausedError);
});

test("a new month isn't assumed until it has begun in every time zone that matters", () => {
  assert.equal(monthStart(Date.parse("2026-02-01T06:00:00Z")), "2026-01-01");
  assert.equal(monthStart(Date.parse("2026-02-01T13:00:00Z")), "2026-02-01");
  assert.equal(monthStart(Date.parse("2027-01-01T03:00:00Z")), "2026-12-01");
});
