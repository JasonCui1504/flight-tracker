// The names on the map: countries, provinces, cities and seas (public/map.json,
// from scripts/build-map.mjs). As on the Atlas at travel.jascui.com, a name shows
// once there's room for it, and never on top of another.

export type MapNames = {
  /** name, lon, lat, size (steradians) */
  countries: [string, number, number, number][];
  /** name, short name, lon, lat, size */
  provinces: [string, string, number, number, number][];
  /** name, lon, lat, web-map zoom level to show it from; soonest first */
  cities: [string, number, number, number][];
  seas: [string, number, number, number][];
};

/** left, top, right, bottom */
export type Box = [number, number, number, number];

type Style = { font: string; fill: string };

export function drawNames(
  c: CanvasRenderingContext2D,
  names: MapNames,
  {
    project,
    scale,
    w,
    h,
    family,
    taken,
    line,
  }: {
    project: (p: [number, number]) => [number, number] | null;
    scale: number;
    w: number;
    h: number;
    family: string;
    /** Spots nothing may cover. */
    taken: Box[];
    /** The flight's path: names keep off it, but a city's dot may be on it. */
    line: Box[];
  },
) {
  const country: Style = { font: `500 12px ${family}`, fill: "#a9c0b3" };
  const province: Style = { font: `400 11px ${family}`, fill: "#7d978a" };
  const city: Style = { font: `400 11.5px ${family}`, fill: "#cfdfd4" };
  const sea: Style = { font: `italic 400 11.5px ${family}`, fill: "#5f8f8f" };

  const clear = (b: Box, of: Box[]) => !of.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]);
  const free = (b: Box) => b[0] >= 4 && b[1] >= 4 && b[2] <= w - 4 && b[3] <= h - 4 && clear(b, taken) && clear(b, line);
  const write = (text: string, x: number, y: number, style: Style) => {
    c.lineWidth = 3;
    c.lineJoin = "round";
    c.strokeStyle = "#0d1a1a";
    c.strokeText(text, x, y);
    c.fillStyle = style.fill;
    c.fillText(text, x, y);
  };
  const width = (text: string, style: Style) => {
    c.font = style.font;
    return c.measureText(text).width;
  };
  /** Writes a name centred on a point, if nothing's there. */
  const centred = (text: string, at: [number, number], style: Style) => {
    const half = width(text, style) / 2;
    const box: Box = [at[0] - half - 3, at[1] - 9, at[0] + half + 3, at[1] + 9];
    if (!free(box)) return;
    taken.push(box);
    write(text, at[0] - half, at[1], style);
  };

  const area = scale * scale; // pixels per steradian
  // The zoom level a web map would call this.
  const zoom = Math.log2((scale * 2 * Math.PI) / 256);

  for (const [name, lon, lat, size] of names.countries) {
    const px = size * area;
    if (px < 500) break; // biggest first
    if (px > w * h * 1.5) continue; // we're inside it: its provinces and cities say more
    const at = project([lon, lat]);
    if (at && width(name, country) < Math.sqrt(px) * 1.2) centred(name, at, country);
  }
  for (const [name, lon, lat, from] of names.seas) {
    if (from > zoom + 0.6) break; // widest seas first
    const at = project([lon, lat]);
    if (at) centred(name, at, sea);
  }

  const drawCities = (after: number, upTo: number) => {
    for (const [name, lon, lat, from] of names.cities) {
      if (from <= after) continue;
      if (from > upTo) break;
      const at = project([lon, lat]);
      if (!at || at[0] < 0 || at[1] < 0 || at[0] > w || at[1] > h) continue;
      const long = width(name, city);
      const dot: Box = [at[0] - 4, at[1] - 4, at[0] + 4, at[1] + 4];
      if (!clear(dot, taken)) continue;
      // Beside the dot if there's room, else off one of its corners.
      const [right, left] = [at[0] + 6, at[0] - 6 - long];
      const spot = [[right, 0], [left, 0], [right, 11], [left, -11], [right, -11], [left, 11]].find(([x, dy]) => free([x - 3, at[1] + dy - 8, x + long + 3, at[1] + dy + 8]));
      if (!spot) continue;
      const [x, dy] = spot;
      taken.push(dot, [x - 3, at[1] + dy - 8, x + long + 3, at[1] + dy + 8]);
      c.beginPath();
      c.arc(at[0], at[1], 2, 0, 7);
      c.fillStyle = city.fill;
      c.fill();
      write(name, x, at[1] + dy, city);
    }
  };

  // The biggest cities, then provinces, then the rest of the cities in what space is left.
  drawCities(-1, zoom - 1);
  if (scale > 400) {
    for (const [name, short, lon, lat, size] of names.provinces) {
      const px = size * area;
      if (px < 400) break;
      const at = project([lon, lat]);
      if (!at) continue;
      if (width(name, province) < Math.sqrt(px)) centred(name, at, province);
      else if (short) centred(short, at, province);
    }
  }
  drawCities(zoom - 1, zoom + 0.2);
}
