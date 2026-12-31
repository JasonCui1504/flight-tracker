import assert from "node:assert/strict";
import { test } from "node:test";
import { validEndpoint } from "./alerts.ts";
import { fromTimer } from "./timer.ts";

test("alerts only go to the browsers' own services", () => {
  for (const ok of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/x", "https://wns2-by3p.notify.windows.com/w/?token=x"]) assert.ok(validEndpoint(ok), ok);
  for (const no of ["http://fcm.googleapis.com/x", "https://evil.test/x", "https://web.push.apple.com.evil.test/", "https://a@fcm.googleapis.com/", "https://127.0.0.1/", 5]) assert.ok(!validEndpoint(no), String(no));
});

test("only the timer may start a check", () => {
  const from = (authorization?: string) => fromTimer(new Request("http://x/api/watch", { headers: authorization ? { authorization } : {} }));
  delete process.env.CRON_SECRET;
  assert.equal(from("Bearer undefined"), false);
  process.env.CRON_SECRET = "s3cret";
  assert.equal(from("Bearer s3cret"), true);
  assert.equal(from("Bearer s3creT"), false);
  assert.equal(from(), false);
});
