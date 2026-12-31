// The site's own memory: Upstash Redis, through its web API. Vercel fills in the
// variables when Upstash is connected to the project. One owner, so one of everything.
import type { Saved } from "./saved.ts";

const address = () => process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const token = () => process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;

export const hasStore = () => Boolean(address() && token());

export async function redis<T>(...command: (string | number)[]): Promise<T> {
  const r = await fetch(address()!, {
    method: "POST",
    headers: { authorization: `Bearer ${token()}`, "content-type": "application/json" },
    body: JSON.stringify(command),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  const body = (await r.json().catch(() => ({}))) as { result?: T; error?: string };
  if (!r.ok || body.error) throw new Error(`redis ${command[0]}: ${body.error ?? r.status}`);
  return body.result as T;
}

/** HGETALL answers with a flat list: name, value, name, value. */
async function all<T>(hash: string): Promise<T[]> {
  const flat = (await redis<string[] | null>("HGETALL", hash)) ?? [];
  return flat.filter((_, i) => i % 2).map((v) => JSON.parse(v) as T);
}

const SAVED = "flights:saved";
export const savedFlights = () => all<Saved>(SAVED);
export const putSaved = (s: Saved) => redis("HSET", SAVED, s.id, JSON.stringify(s));
/** Only if it's still on the list: it may have been removed while FlightAware was being asked. */
export const updateSaved = (s: Saved) => redis<number>("EVAL", "if redis.call('HEXISTS',KEYS[1],ARGV[1])==1 then redis.call('HSET',KEYS[1],ARGV[1],ARGV[2]) return 1 end return 0", 1, SAVED, s.id, JSON.stringify(s));
export const removeSaved = (...ids: string[]) => redis("HDEL", SAVED, ...ids);

export type Device = { endpoint: string; p256dh: string; auth: string };
const DEVICES = "flights:devices";
export const devices = () => all<Device>(DEVICES);
export const putDevice = (d: Device) => redis("HSET", DEVICES, d.endpoint, JSON.stringify(d));
export const removeDevice = (endpoint: string) => redis("HDEL", DEVICES, endpoint);

/** A value made on first use and then kept. Two first uses at once end up with the same one. */
export async function lasting(name: string, make: () => string): Promise<string> {
  const saved = await redis<string | null>("GET", name);
  if (saved) return saved;
  await redis("SET", name, make(), "NX");
  return (await redis<string>("GET", name))!;
}

/** True for one caller at a time, for at most this many seconds. */
export const lock = async (name: string, seconds: number) => (await redis<string | null>("SET", name, "1", "NX", "EX", seconds)) === "OK";
export const unlock = (name: string) => redis("DEL", name);
