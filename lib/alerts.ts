// Phone alerts, as web push notifications.
import * as webpush from "web-push"; // v4 has no default export, though its types claim one
import { devices, lasting, removeDevice, type Device } from "./store.ts";

export type Message = { title: string; body: string; url: string; tag?: string };

/** Only the browsers' own push services: the server posts to this address, so it can't be just any URL. */
export function validEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > 1000) return false;
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.port && !u.username && /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)+notify\.windows\.com)$/.test(u.hostname);
  } catch {
    return false;
  }
}

/** The key pair that signs the alerts, made on first use. */
export const pushKeys = async () => JSON.parse(await lasting("flights:push-keys", () => JSON.stringify(webpush.generateVAPIDKeys()))) as { publicKey: string; privateKey: string };

export async function push(d: Device, message: Message): Promise<void> {
  await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, JSON.stringify(message), {
    vapidDetails: { subject: "https://flights.jascui.com", ...(await pushKeys()) },
    TTL: 3 * 3600, // still delivered to a phone that was in flight mode for a while
    urgency: "high",
    timeout: 10_000,
  });
}

/** Sends to every phone, and forgets the ones that have switched alerts off. */
export async function tellEveryone(message: Message): Promise<void> {
  await Promise.all(
    (await devices()).map((d) =>
      push(d, message).catch(async (e: { statusCode?: number }) => {
        if (e.statusCode === 404 || e.statusCode === 410) await removeDevice(d.endpoint);
        else console.error("alert not sent:", e.statusCode ?? e);
      }),
    ),
  );
}
