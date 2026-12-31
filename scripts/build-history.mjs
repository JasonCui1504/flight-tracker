// Builds public/history from the US Bureau of Transportation Statistics' record
// of every domestic flight on the big US airlines ("Marketing Carrier On-Time
// Performance", public domain). Regional partners count under the airline that
// sold the ticket, so a United Express flight is a United one.
//
//   node scripts/build-history.mjs 2025-11 2026-10     (twelve months, both included)
//
// Downloads about 30 MB a month into .history-cache (or $HISTORY_CACHE), which
// isn't committed. New months appear about two months after they end. Needs unzip and curl.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { createInterface } from "node:readline";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { airport } from "../lib/airports.ts";
import { bucket, months } from "../lib/history.ts";
import { RENAMED } from "../lib/renamed.ts";

const [first, last] = process.argv.slice(2);
if (!/^\d{4}-\d\d$/.test(first ?? "") || !/^\d{4}-\d\d$/.test(last ?? "")) throw new Error("Give the first and last month, like 2025-11 2026-10");
const span = months({ first, last });
if (span.length !== 12) throw new Error(`That's ${span.length} months; the site expects 12.`);

const cache = process.env.HISTORY_CACHE ?? new URL("../.history-cache", import.meta.url).pathname;
const file = ([m, y]) => `${cache}/${y}-${m}.zip`;
const url = ([m, y]) => `https://transtats.bts.gov/PREZIP/On_Time_Marketing_Carrier_On_Time_Performance_Beginning_January_2018_${y}_${m}.zip`;
if (isMainThread) mkdirSync(cache, { recursive: true });
for (const month of isMainThread ? span : []) {
  if (existsSync(file(month))) continue;
  console.log("downloading", month.join("/"));
  execFileSync("curl", ["-sSfL", "--retry", "3", "-o", `${file(month)}.part`, url(month)], { stdio: "inherit" });
  renameSync(`${file(month)}.part`, file(month));
}

// An airport whose code changed during the year is one airport, under its new code.
const renamed = Object.fromEntries(RENAMED);
const current = (code) => renamed[code] ?? code;

const cells = (line) => {
  const out = [];
  for (let i = 0; i <= line.length; ) {
    const quoted = line[i] === '"';
    const end = quoted ? line.indexOf('"', i + 1) : line.indexOf(",", i);
    if (end < 0) {
      out.push(line.slice(i));
      break;
    }
    out.push(line.slice(quoted ? i + 1 : i, end));
    i = quoted ? end + 2 : end + 1;
  }
  return out;
};

async function read(month) {
  const unzip = spawn("unzip", ["-p", file(month), "*.csv"], { stdio: ["ignore", "pipe", "inherit"] });
  const done = new Promise((resolve, reject) => unzip.on("close", (code) => (code ? reject(new Error(`unzip ${file(month)}: ${code}`)) : resolve())));
  let col;
  const tallies = new Map();
  let n = 0;
  for await (const line of createInterface({ input: unzip.stdout, crlfDelay: Infinity })) {
    const c = cells(line);
    if (!col) {
      col = Object.fromEntries(c.map((name, i) => [name.trim(), i]));
      for (const need of ["Month", "IATA_Code_Marketing_Airline", "Origin", "Dest", "CRSDepTime", "ArrDelay", "Cancelled", "Diverted", "Duplicate"]) if (!(need in col)) throw new Error(`no ${need} column in ${file(month)}`);
      continue;
    }
    if (c[col.Duplicate] === "Y") continue;
    if (Number(c[col.Month]) !== month[0]) throw new Error(`${file(month)} has month ${c[col.Month]}`);
    const late = c[col.ArrDelay];
    const slot = Number(c[col.Cancelled]) ? 0 : Number(c[col.Diverted]) ? 1 : late === "" ? -1 : bucket(Number(late));
    if (slot < 0) continue;
    const hour = Math.floor(Number(c[col.CRSDepTime]) / 100) % 24;
    const route = `${current(c[col.Origin])} ${current(c[col.Dest])} ${c[col.IATA_Code_Marketing_Airline]}`;
    for (const key of [`${route} h ${hour}`, `${route} m ${month[0]}`]) {
      let t = tallies.get(key);
      if (!t) tallies.set(key, (t = []));
      t[slot] = (t[slot] ?? 0) + 1;
    }
    n++;
  }
  await done;
  console.log(month.join("/"), n, "flights");
  return tallies;
}

// Each month is read on a thread of its own.
if (!isMainThread) {
  parentPort.postMessage(await read(workerData));
  process.exit();
}
const readApart = (month) =>
  new Promise((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url), { workerData: month, argv: [first, last] });
    w.once("message", resolve);
    w.once("error", reject);
    w.once("exit", () => reject(new Error(`reading ${month.join("/")} stopped early`)));
  });

const total = new Map();
const queue = [...span];
await Promise.all(
  Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
    for (let month; (month = queue.shift()); ) {
      for (const [key, t] of await readApart(month)) {
        const sum = total.get(key) ?? [];
        t.forEach((v, i) => (sum[i] = (sum[i] ?? 0) + v));
        total.set(key, sum);
      }
    }
  }),
);

const origins = {};
for (const [key, t] of [...total].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))) {
  const [from, to, airline, kind, which] = key.split(" ");
  const r = (((origins[from] ??= {})[to] ??= {})[airline] ??= { h: {}, m: {} });
  r[kind][which] = Array.from(t, (v) => v ?? 0);
}

// Routes hardly flown say nothing, and there are thousands of them.
const count = (r) => Object.values(r.h).flat().reduce((a, b) => a + b, 0);
for (const dests of Object.values(origins))
  for (const [to, airlines] of Object.entries(dests)) {
    for (const [a, r] of Object.entries(airlines)) if (count(r) < 20) delete airlines[a];
    if (!Object.keys(airlines).length) delete dests[to];
  }

const served = [...new Set(Object.entries(origins).flatMap(([from, d]) => (Object.keys(d).length ? [from, ...Object.keys(d)] : [])))].sort();
const airports = {};
for (const code of served) {
  const a = airport(code);
  if (!a) throw new Error(`No details for airport ${code}: update lib/airports.json, or lib/renamed.ts if its code changed.`);
  airports[code] = [a.name, a.city, a.lat, a.lon, a.tz];
}
const out = new URL("../public/history/", import.meta.url);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
let bytes = 0;
for (const from of served) {
  const json = JSON.stringify(origins[from] ?? {});
  bytes += json.length;
  writeFileSync(new URL(`${from}.json`, out), json);
}
writeFileSync(new URL("index.json", out), JSON.stringify({ first, last, airports }));
console.log(served.length, "airports,", (bytes / 1e6).toFixed(1), "MB");
