// Builds lib/airports.json from the airportsdata CSV (MIT, github.com/mborsetti/airportsdata).
// Run: pip download --no-deps airportsdata, unzip the wheel, then
//      node scripts/build-airports.mjs path/to/airports.csv
import { readFileSync, writeFileSync } from "node:fs";

const cells = (line) => [...line.matchAll(/("((?:[^"]|"")*)"|[^,]*)(,|$)/g)].map((m) => (m[2] ?? m[1]).replaceAll('""', '"'));
const [head, ...lines] = readFileSync(process.argv[2], "utf8").trim().split(/\r?\n/);
const cols = cells(head).filter(Boolean);
const out = {};
for (const line of lines) {
  const c = cells(line);
  const a = Object.fromEntries(cols.map((k, i) => [k, c[i]]));
  if (!a.iata) continue;
  out[a.iata] = [a.name, a.city, Number((+a.lat).toFixed(4)), Number((+a.lon).toFixed(4)), a.tz, a.icao];
}
const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync(new URL("../lib/airports.json", import.meta.url), JSON.stringify(sorted).replaceAll("],", "],\n") + "\n");
console.log(Object.keys(sorted).length, "airports");
