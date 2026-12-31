// Builds public/map.json from Natural Earth (public domain): land, country and
// province lines, lakes, and the names of countries, provinces, cities and seas.
//
// The outlines come from the world-atlas package. The rest is downloaded from
// github.com/nvkelso/natural-earth-vector, or read from a folder if one is given:
//   node scripts/build-map.mjs [folder with the .geojson files]
import { readFileSync, writeFileSync } from "node:fs";
import { geoArea, geoCentroid, geoContains } from "d3-geo";
import { feature, merge, mesh } from "topojson-client";
import { topology } from "topojson-server";

const folder = process.argv[2];
const atlas = (name) => JSON.parse(readFileSync(new URL(`../node_modules/world-atlas/${name}.json`, import.meta.url), "utf8"));
const naturalEarth = async (name) => {
  const file = `${name}.geojson`;
  if (folder) return JSON.parse(readFileSync(`${folder}/${file}`, "utf8")).features;
  const r = await fetch(`https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/${file}`);
  if (!r.ok) throw new Error(`${file}: ${r.status}`);
  return (await r.json()).features;
};

const [lakes, provinceLines, provinces, cities, seas] = await Promise.all(
  ["ne_50m_lakes", "ne_50m_admin_1_states_provinces_lines", "ne_50m_admin_1_states_provinces_lakes", "ne_10m_populated_places_simple", "ne_50m_geography_marine_polys"].map(naturalEarth),
);
const world = atlas("countries-50m");
const coarse = atlas("countries-110m");

const shape = (geometry) => ({ type: "Feature", properties: {}, geometry });
/** The separate pieces of an area, each wound the way d3 expects (so it isn't read as "everywhere else"). */
const pieces = (g) =>
  (g.type === "MultiPolygon" ? g.coordinates : [g.coordinates]).map((rings) => {
    const p = { type: "Polygon", coordinates: rings };
    return geoArea(p) > 2 * Math.PI ? { type: "Polygon", coordinates: rings.map((r) => [...r].reverse()) } : p;
  });
const round = (n, digits) => Number(n.toFixed(digits));
/** Where an area's name goes: the middle of its biggest piece. With that piece's size, to tell when the name fits. */
const spot = (g) => {
  const biggest = pieces(g).reduce((a, b) => (geoArea(b) > geoArea(a) ? b : a));
  const [lon, lat] = geoCentroid(biggest);
  return [round(lon, 2), round(lat, 2), Number(geoArea(biggest).toPrecision(3))];
};

const land = merge(world, world.objects.countries.geometries);
const rough = merge(coarse, coarse.objects.countries.geometries);
const bigLakes = lakes.filter((f) => f.properties.min_zoom <= 4);

const SHORT = {
  "United States of America": "United States",
  "Central African Rep.": "C. African Rep.",
  "Dem. Rep. Congo": "DR Congo",
  "Bosnia and Herz.": "Bosnia",
  "United Arab Emirates": "UAE",
};
const biggestFirst = (a, b) => b.at(-1) - a.at(-1);

const names = {
  // name, lon, lat, size
  countries: feature(world, world.objects.countries)
    .features.map((f) => [SHORT[f.properties.name] ?? f.properties.name, ...spot(f.geometry)])
    .sort(biggestFirst),
  // name, short name (where people know them), lon, lat, size
  provinces: provinces
    .filter((f) => ["United States of America", "Canada", "Australia", "Brazil", "China", "India"].includes(f.properties.admin))
    .map((f) => [f.properties.name_en ?? f.properties.name, /United|Canada|Australia/.test(f.properties.admin) ? (f.properties.postal ?? "") : "", ...spot(f.geometry)])
    .sort(biggestFirst),
  // name, lon, lat, the web-map zoom level it's worth showing from
  cities: cities
    .map((f) => f.properties)
    .filter((p) => p.min_zoom <= 6)
    .sort((a, b) => a.min_zoom - b.min_zoom || b.pop_max - a.pop_max)
    .map((p) => [p.name.replace(/\s+/g, " ").replace(/^Ft\. /, "Fort "), round(p.longitude, 2), round(p.latitude, 2), p.min_zoom]),
  // name, lon, lat, zoom level as above
  seas: seas
    // The Southern Ocean is a ring round the pole: it has no middle to put a name in.
    .filter((f) => !/River|Passages|Inner Sea|SOUTHERN/.test(f.properties.name))
    .map((f) => {
      const [lon, lat] = spot(f.geometry);
      const name = (f.properties.name_en ?? f.properties.name).toLowerCase().replace(/(^|[\s-])(?!of\b|the\b)\p{L}/gu, (c) => c.toUpperCase());
      return [name, lon, lat, f.properties.min_label];
    })
    .filter(([, lon, lat]) => !geoContains(land, [lon, lat]))
    .sort((a, b) => a[3] - b[3]),
};

const out = topology(
  {
    land: shape(land),
    borders: mesh(world, world.objects.countries, (a, b) => a !== b),
    provinces: { type: "FeatureCollection", features: provinceLines.map((f) => shape(f.geometry)) },
    lakes: { type: "FeatureCollection", features: bigLakes.flatMap((f) => pieces(f.geometry).map(shape)) },
    // Drawn while the globe is being moved, when the detailed outline is too slow.
    coarse: shape(rough),
  },
  1e5,
);
const json = JSON.stringify({ ...out, names });
writeFileSync(new URL("../public/map.json", import.meta.url), json);
console.log(`public/map.json ${(json.length / 1024).toFixed(0)} KB:`, Object.entries(names).map(([k, v]) => `${v.length} ${k}`).join(", "), `${bigLakes.length} lakes`);
