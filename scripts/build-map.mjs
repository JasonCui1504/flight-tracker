// Builds public/map.json: world land + country borders (Natural Earth 1:50m) and
// US state lines, trimmed so the browser downloads as little as possible.
// Run: node scripts/build-map.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { feature, merge, mesh } from "topojson-client";
import { topology } from "topojson-server";
import { presimplify, quantile, simplify } from "topojson-simplify";

const load = (path) => JSON.parse(readFileSync(new URL(`../node_modules/${path}`, import.meta.url), "utf8"));
const world = load("world-atlas/countries-50m.json");
const coarse = load("world-atlas/countries-110m.json");
const us = load("us-atlas/states-10m.json");

const thin = (topo, keep) => {
  const t = presimplify(topo);
  return simplify(t, quantile(t, 1 - keep));
};
const usThin = thin(us, 0.25);

const out = topology(
  {
    land: { type: "Feature", properties: {}, geometry: merge(world, world.objects.countries.geometries) },
    borders: mesh(world, world.objects.countries, (a, b) => a !== b),
    // Drawn while the globe is being moved, when the detailed outline is too slow.
    coarse: { type: "Feature", properties: {}, geometry: merge(coarse, coarse.objects.countries.geometries) },
    states: mesh(usThin, usThin.objects.states, (a, b) => a !== b),
  },
  1e5,
);
feature(out, out.objects.land); // throws if the result is malformed
const json = JSON.stringify(out);
writeFileSync(new URL("../public/map.json", import.meta.url), json);
console.log(`public/map.json ${(json.length / 1024).toFixed(0)} KB`);
