import assert from "node:assert/strict";
import { test } from "node:test";
import { validEndpoint } from "./alerts.ts";
import { siteFor } from "./timer.ts";

test("the timer calls an address that works", () => {
  const from = (host: string) => new Request("http://localhost:3000/api/saved", { headers: { host } });
  const vercel = { VERCEL_ENV: "production", VERCEL_URL: "x-abc.vercel.app", VERCEL_PROJECT_PRODUCTION_URL: "flights.example.com" };
  assert.equal(siteFor(from("x.vercel.app"), vercel), "https://x.vercel.app");
  assert.equal(siteFor(from("x-abc.vercel.app"), vercel), "https://flights.example.com");
  assert.equal(siteFor(from("x-git-b.vercel.app"), { ...vercel, VERCEL_ENV: "preview" }), "https://flights.example.com");
  assert.equal(siteFor(from("localhost:3000"), {}), "http://localhost:3000");
});

test("alerts only go to the browsers' own services", () => {
  for (const ok of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/x", "https://wns2-by3p.notify.windows.com/w/?token=x"]) assert.ok(validEndpoint(ok), ok);
  for (const no of ["http://fcm.googleapis.com/x", "https://evil.test/x", "https://web.push.apple.com.evil.test/", "https://a@fcm.googleapis.com/", "https://127.0.0.1/", 5]) assert.ok(!validEndpoint(no), String(no));
});
