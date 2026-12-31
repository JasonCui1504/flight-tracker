import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Saved } from "./saved.ts";
import { getValue, lasting, lock, putSaved, removeSaved, removeValue, savedFlights, setValue, unlock, updateSaved } from "./store.ts";

const dir = mkdtempSync(join(tmpdir(), "flights-"));
process.env.TURSO_DATABASE_URL = `file:${join(dir, "test.db")}`;
after(() => rmSync(dir, { recursive: true, force: true }));

test("saved flights are kept, changed and removed", async () => {
  const s: Saved = { id: "UAL1-2027-01-05", ident: "UA1", icao: "UAL1", date: "2027-01-05", flight: null, checked: 0, told: null };
  await putSaved(s);
  assert.equal(await updateSaved({ ...s, checked: 5 }), true);
  assert.deepEqual(await savedFlights(), [{ ...s, checked: 5 }]);
  await removeSaved(s.id);
  assert.equal(await updateSaved(s), false, "a removed flight doesn't come back");
  assert.deepEqual(await savedFlights(), []);
});

test("values, first-use values and locks", async () => {
  await setValue("a", "1");
  await setValue("a", "2");
  assert.equal(await getValue("a"), "2");
  await removeValue("a");
  assert.equal(await getValue("a"), null);
  const made = await Promise.all([1, 2, 3].map((n) => lasting("key", () => `made ${n}`)));
  assert.equal(new Set(made).size, 1);
  assert.deepEqual((await Promise.all([lock("w", 60), lock("w", 60), lock("w", 60)])).filter(Boolean).length, 1);
  await unlock("w");
  assert.equal(await lock("w", -1), true);
  assert.equal(await lock("w", 60), true, "a lapsed lock can be taken");
});
