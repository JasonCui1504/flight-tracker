import { noStore } from "@/lib/access";
import { push, pushKeys, validEndpoint } from "@/lib/alerts";
import { forOwner } from "@/lib/owner";
import { putDevice, removeDevice } from "@/lib/store";

/** The key a phone needs to sign up. */
export const GET = forOwner(async () => Response.json({ key: (await pushKeys()).publicKey }, noStore));

/** Signs a phone up. `hello` sends it a first alert, to show that it works. */
export const POST = forOwner(async (request) => {
  const { subscription, hello } = (await request.json().catch(() => ({}))) as { subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }; hello?: boolean };
  const { endpoint, keys } = subscription ?? {};
  const text = (x: unknown): x is string => typeof x === "string" && /^[\w-]{10,200}=*$/.test(x);
  if (!validEndpoint(endpoint) || !text(keys?.p256dh) || !text(keys?.auth)) return Response.json({ error: "This browser's alerts aren't supported." }, { status: 400, ...noStore });
  const device = { endpoint, p256dh: keys.p256dh, auth: keys.auth };
  if (hello) await push(device, { title: "Flight alerts are on", body: "You'll hear when your saved flights leave the gate, take off, land and arrive.", url: "/saved" });
  await putDevice(device);
  return Response.json({ ok: true }, noStore);
});

export const DELETE = forOwner(async (request) => {
  const { endpoint } = (await request.json().catch(() => ({}))) as { endpoint?: unknown };
  if (typeof endpoint === "string") await removeDevice(endpoint);
  return Response.json({ ok: true }, noStore);
});
