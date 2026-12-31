// The site's own memory: a Turso (SQLite) database with one small table. One owner, so one of everything.
import { createClient, type Client } from "@libsql/client";
import type { Saved } from "./saved.ts";

export const hasStore = () => Boolean(process.env.TURSO_DATABASE_URL);

let ready: Promise<Client> | null = null;

/** The database, with its table made on first use. */
function open(): Promise<Client> {
  ready ??= (async () => {
    const db = createClient({ url: process.env.TURSO_DATABASE_URL!, authToken: process.env.TURSO_AUTH_TOKEN });
    // `until` is only used by locks: when they lapse, in ms.
    await db.execute("CREATE TABLE IF NOT EXISTS flights_store (kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, until INTEGER, PRIMARY KEY (kind, id))");
    return db;
  })().catch((e) => {
    ready = null; // try again next time
    throw e;
  });
  return ready;
}

const run = async (sql: string, ...args: (string | number)[]) => (await open()).execute({ sql, args });

const put = (kind: string, id: string, value: string) => run("INSERT INTO flights_store (kind, id, value) VALUES (?, ?, ?) ON CONFLICT (kind, id) DO UPDATE SET value = excluded.value", kind, id, value);
const remove = (kind: string, id: string) => run("DELETE FROM flights_store WHERE kind = ? AND id = ?", kind, id);
const all = async <T>(kind: string) => (await run("SELECT value FROM flights_store WHERE kind = ?", kind)).rows.map((r) => JSON.parse(String(r.value)) as T);

export const savedFlights = () => all<Saved>("saved");
export const putSaved = (s: Saved) => put("saved", s.id, JSON.stringify(s));
/** Only if it's still on the list: it may have been removed while FlightAware was being asked. */
export const updateSaved = async (s: Saved) => (await run("UPDATE flights_store SET value = ? WHERE kind = 'saved' AND id = ?", JSON.stringify(s), s.id)).rowsAffected > 0;
export const removeSaved = (id: string) => remove("saved", id);

export type Device = { endpoint: string; p256dh: string; auth: string };
export const devices = () => all<Device>("device");
export const putDevice = (d: Device) => put("device", d.endpoint, JSON.stringify(d));
export const removeDevice = (endpoint: string) => remove("device", endpoint);

/** Single values, by name. */
export const getValue = async (name: string) => {
  const row = (await run("SELECT value FROM flights_store WHERE kind = 'value' AND id = ?", name)).rows[0];
  return row ? String(row.value) : null;
};
export const setValue = (name: string, value: string) => put("value", name, value);
export const removeValue = (name: string) => remove("value", name);

/** A value made on first use and then kept. Two first uses at once end up with the same one. */
export async function lasting(name: string, make: () => string): Promise<string> {
  const saved = await getValue(name);
  if (saved) return saved;
  await run("INSERT OR IGNORE INTO flights_store (kind, id, value) VALUES ('value', ?, ?)", name, make());
  return (await getValue(name))!;
}

/** True for one caller at a time, for at most this many seconds. */
export async function lock(name: string, seconds: number): Promise<boolean> {
  const now = Date.now();
  const r = await run("INSERT INTO flights_store (kind, id, value, until) VALUES ('lock', ?, '', ?) ON CONFLICT (kind, id) DO UPDATE SET until = excluded.until WHERE until < ?", name, now + seconds * 1000, now);
  return r.rowsAffected > 0;
}
export const unlock = (name: string) => remove("lock", name);
