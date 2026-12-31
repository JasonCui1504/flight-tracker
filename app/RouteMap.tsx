"use client";

import { geoGraticule10, geoOrthographic, geoPath, geoDistance, geoInterpolate, type GeoPermissibleObjects } from "d3-geo";
import { useCallback, useEffect, useRef, useState } from "react";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import type { Place, Position } from "@/lib/flight";
import type { LonLat } from "@/lib/track";
import { drawNames, type Box, type MapNames } from "./mapNames";

type Point = [number, number];
type World = Record<"land" | "borders" | "provinces" | "lakes" | "coarse", GeoPermissibleObjects> & { names: MapNames };
export type Route = { from: Place | null; to: Place | null };
type View = { lon: number; lat: number; scale: number; x: number; y: number };

const NONE: Route[] = [];
const DEG = 180 / Math.PI;
const MAX_SCALE = 40_000;
const graticule = geoGraticule10();
/** Same sea and land as the Atlas on travel.jascui.com. */
const SEA = "#0d1a1a";
const LAND = "#25342c";

let worldPromise: Promise<World> | undefined;
const loadWorld = () =>
  (worldPromise ??= fetch("/map.json")
    .then((r) => (r.ok ? (r.json() as Promise<Topology<Record<string, GeometryCollection>> & { names: MapNames }>) : Promise.reject(new Error(`map ${r.status}`))))
    .then((t) => {
      const part = (name: string) => feature(t, t.objects[name]);
      return { land: part("land"), borders: part("borders"), provinces: part("provinces"), lakes: part("lakes"), coarse: part("coarse"), names: t.names };
    })
    .catch((e) => {
      worldPromise = undefined;
      throw e;
    }));

const point = (p: { lat: number | null; lon: number | null } | null): Point | null => (p?.lat != null && p.lon != null ? [p.lon, p.lat] : null);

/** The view that frames the route, looking from a little off to the side so long routes read as arcs. */
function frame(from: Point | null, to: Point | null, plane: Point | null, w: number, h: number, most?: number): View {
  const globe = Math.min(w, h) * 0.46;
  const only = from ?? to ?? plane;
  if (!only) return { lon: -40, lat: 28, scale: globe, x: w / 2, y: h / 2 };
  if (!from || !to || geoDistance(from, to) < 1e-4) return { lon: only[0], lat: only[1], scale: globe * 6, x: w / 2, y: h / 2 };

  const [lon, midLat] = geoInterpolate(from, to)(0.5);
  const tilt = geoDistance(from, to) * DEG * 0.25;
  const lat = Math.max(-75, Math.min(75, midLat - (midLat >= 0 ? tilt : -tilt)));
  const p = geoOrthographic().rotate([-lon, -lat]).scale(1).translate([0, 0]).clipAngle(null as unknown as number);
  return fit(between(from, to, 20).map((c) => p(c)!), lon, lat, w, h, most);
}

const between = (p: Point, q: Point, steps: number): Point[] => {
  const along = geoInterpolate(p, q);
  return Array.from({ length: steps + 1 }, (_, i) => along(i / steps));
};

/** The view that fits several routes at once. */
function frameAll(routes: [Point, Point][], w: number, h: number): View {
  const points = routes.flatMap(([p, q]) => between(p, q, 20));
  // The middle of their spread, as seen from the average direction.
  const sum = points.reduce((s, [lon, lat]) => [s[0] + Math.cos(lat / DEG) * Math.cos(lon / DEG), s[1] + Math.cos(lat / DEG) * Math.sin(lon / DEG), s[2] + Math.sin(lat / DEG)], [0, 0, 0]);
  const lon = Math.atan2(sum[1], sum[0]) * DEG;
  const lat = Math.max(-75, Math.min(75, Math.atan2(sum[2], Math.hypot(sum[0], sum[1])) * DEG));
  // Too far apart to see together: the whole globe, turned to the first of them.
  if (points.some((p) => geoDistance(p, [lon, lat]) > 1.4)) return frame(...routes[0], null, w, h, Math.min(w, h) * 0.46);
  const p = geoOrthographic().rotate([-lon, -lat]).scale(1).translate([0, 0]);
  return fit(points.map((c) => p(c)!), lon, lat, w, h);
}

/** Scales and places the globe so that these points (at scale 1) fill the map. */
function fit(points: Point[], lon: number, lat: number, w: number, h: number, most = 9000): View {
  const xs = points.map((c) => c[0]);
  const ys = points.map((c) => c[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const padX = Math.min(70, w * 0.16);
  const padY = Math.min(80, h * 0.2);
  const scale = Math.min((w - 2 * padX) / Math.max(x1 - x0, 1e-3), (h - 2 * padY) / Math.max(y1 - y0, 1e-3), most);
  return { lon, lat, scale, x: w / 2 - ((x0 + x1) / 2) * scale, y: h / 2 - ((y0 + y1) / 2) * scale };
}

/** Give it a `key` per route: a new route is framed afresh, while a moving plane leaves the view alone. */
export default function RouteMap({ from, to, plane, estimated, track, others = NONE, label }: { from: Place | null; to: Place | null; plane: Position | null; estimated: boolean; /** Where it was heard, a list per unbroken stretch. */ track: LonLat[][] | null; /** More routes to show, less brightly. Keep the same array between renders. */ others?: Route[]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<View | null>(null);
  const moved = useRef(false);
  const pending = useRef(0);
  const moving = useRef(false);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [world, setWorld] = useState<World | null>(null);
  const [offCentre, setOffCentre] = useState(false);

  useEffect(() => {
    let live = true;
    loadWorld().then(
      (w) => live && setWorld(w),
      () => {}, // The route still draws on a bare globe.
    );
    return () => {
      live = false;
    };
  }, []);

  const paint = useCallback(() => {
    const el = canvas.current;
    const c = el?.getContext("2d");
    if (!el || !c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (!w || !h) return;
    if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
      el.width = Math.round(w * dpr);
      el.height = Math.round(h * dpr);
    }
    const a = point(from);
    const b = point(to);
    const more = others.flatMap((r): { route: Route; ends: [Point, Point] }[] => {
      const [p, q] = [point(r.from), point(r.to)];
      return p && q ? [{ route: r, ends: [p, q] }] : [];
    });
    if (view.current && moved.current) {
      // Left where it was put.
    } else if (more.length) view.current = frameAll([...(a && b ? [[a, b] as [Point, Point]] : []), ...more.map((m) => m.ends)], w, h);
    else view.current = frame(a ?? track?.[0]?.[0] ?? null, b ?? point(plane), point(plane), w, h);
    const v = view.current;

    const projection = geoOrthographic()
      .rotate([-v.lon, -v.lat])
      .scale(v.scale)
      .translate([v.x, v.y])
      .precision(0.6)
      .clipExtent([
        [-20, -20],
        [w + 20, h + 20],
      ]);
    const path = geoPath(projection, c);
    const stroke = (o: GeoPermissibleObjects, colour: string, width: number, dash: number[] = []) => {
      c.beginPath();
      path(o);
      c.setLineDash(dash);
      c.strokeStyle = colour;
      c.lineWidth = width;
      c.stroke();
      c.setLineDash([]);
    };

    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    c.beginPath();
    path({ type: "Sphere" });
    c.fillStyle = SEA;
    c.fill();
    stroke(graticule, "#172624", 1);
    if (world) {
      c.beginPath();
      path(moving.current ? world.coarse : world.land);
      c.fillStyle = LAND;
      c.fill();
      if (!moving.current) {
        c.strokeStyle = "#3e5147"; // the coast, still the current path
        c.lineWidth = 0.75;
        c.stroke();
        c.beginPath();
        path(world.lakes);
        c.fillStyle = SEA;
        c.fill();
        if (v.scale > 300) stroke(world.provinces, "#3b5146", 0.75);
        stroke(world.borders, "#5f7a6c", 0.9);
      }
    }
    stroke({ type: "Sphere" }, "#2a3930", 1);

    const line = (p: Point, q: Point): GeoPermissibleObjects => ({ type: "LineString", coordinates: between(p, q, 64) });
    const here = point(plane);
    c.lineCap = "round";
    // What's drawn, also kept clear of place names: the path flown, or else the direct way.
    const legs: LonLat[][] = [];
    const flown = (points: LonLat[]) => {
      legs.push(points);
      stroke({ type: "LineString", coordinates: points }, "#7fd49a", 2.5);
    };
    const unheard = (p: Point, q: Point) => {
      if (geoDistance(p, q) * 6371 < 25) return flown([p, q]);
      legs.push([p, q]);
      stroke(line(p, q), "#7fd49a", 2, [2, 6]);
    };
    for (const { ends } of more) {
      legs.push(ends);
      stroke(line(...ends), "#5f9a78", 1.75);
    }
    if (here && b) {
      legs.push([here, b]);
      stroke(line(here, b), "#8aa498", 2, [2, 6]);
    }
    if (track?.length) {
      if (a) unheard(a, track[0][0]);
      track.forEach((points, i) => {
        if (i) unheard(track[i - 1].at(-1)!, points[0]);
        if (points.length > 1) flown(points);
      });
      const end = here ?? b;
      if (end) unheard(track.at(-1)!.at(-1)!, end);
    } else if (a && (here ?? b)) {
      flown([a, (here ?? b)!]);
    }

    const visible = (p: Point) => geoDistance(p, [v.lon, v.lat]) < Math.PI / 2;
    const family = getComputedStyle(el).fontFamily;
    c.font = `600 13px ${family}`;
    c.textBaseline = "middle";
    const ends = [[a, from, b] as const, [b, to, a] as const, ...more.flatMap(({ route, ends: [p, q] }) => [[p, route.from, q] as const, [q, route.to, p] as const])];
    const named = new Set<string>();
    const dots = ends.flatMap(([p, place, other]) => {
      const at = p && visible(p) ? projection(p) : null;
      if (!at || !place || named.has(place.code)) return []; // several routes can share an airport
      named.add(place.code);
      const o = other && projection(other);
      return [{ at, code: place.code, left: Boolean(o && at[0] < o[0]) }];
    });
    // Airport labels sit on the outer side of the route, unless that runs off the
    // edge or into another airport; then on the other side, above or below.
    const labels: Box[] = [];
    const stops = dots.map(({ at, code, left }) => {
      const width = c.measureText(code).width;
      const sides = [at[0] - 11 - width, at[0] + 11];
      if (!left) sides.reverse();
      const spots = [...sides.map((x) => ({ x, y: at[1] })), ...[-17, 17].map((up) => ({ x: at[0] - width / 2, y: at[1] + up }))];
      const area = (s: { x: number; y: number }): Box => [s.x - 3, s.y - 8, s.x + width + 3, s.y + 8];
      const inside = spots.filter((s) => s.x >= 6 && s.x + width <= w - 6);
      const clear = inside.find((s) => {
        const [x0, y0, x1, y1] = area(s);
        return !labels.some((l) => x0 < l[2] && x1 > l[0] && y0 < l[3] && y1 > l[1]) && !dots.some((d) => d.at !== at && d.at[0] > x0 - 5 && d.at[0] < x1 + 5 && d.at[1] > y0 - 5 && d.at[1] < y1 + 5);
      });
      const { x, y } = clear ?? inside[0] ?? spots[0];
      labels.push(area({ x, y }));
      return { at, code, x, y, width };
    });

    // Place names go under all of that, and keep out of its way.
    if (world) {
      const taken: Box[] = stops.flatMap(({ at, x, y, width }): Box[] => [
        [at[0] - 12, at[1] - 12, at[0] + 12, at[1] + 12],
        [x - 4, y - 10, x + width + 4, y + 10],
      ]);
      // Under the zoom buttons, or the panel's rounded top on a phone.
      taken.push(window.innerWidth >= 1024 ? [w - 130, h - 72, w, h] : [0, h - 18, w, h]);
      const line: Box[] = [];
      for (const points of legs) {
        for (let k = 1; k < points.length; k++) {
          const along = geoInterpolate(points[k - 1], points[k]);
          const steps = Math.min(64, Math.max(1, Math.ceil((geoDistance(points[k - 1], points[k]) * v.scale) / 9)));
          for (let i = 0; i <= steps; i++) {
            const g = along(i / steps);
            const on = visible(g) ? projection(g) : null;
            if (on) line.push([on[0] - 5, on[1] - 5, on[0] + 5, on[1] + 5]);
          }
        }
      }
      const craft = here && visible(here) ? projection(here) : null;
      if (craft) taken.push([craft[0] - 17, craft[1] - 17, craft[0] + 17, craft[1] + 17]);
      drawNames(c, world.names, { project: (p) => (geoDistance(p, [v.lon, v.lat]) < 1.15 ? projection(p) : null), scale: v.scale, w, h, family, taken, line });
    }

    c.font = `600 13px ${family}`;
    for (const { at, code, x, y } of stops) {
      c.beginPath();
      c.arc(at[0], at[1], 4.5, 0, 7);
      c.fillStyle = "#deeade";
      c.fill();
      c.lineWidth = 4;
      c.lineJoin = "round";
      c.strokeStyle = "#0d1110";
      c.strokeText(code, x, y);
      c.fillText(code, x, y);
    }

    const at = here && visible(here) ? projection(here) : null;
    if (at && here && plane) {
      // North isn't always up on a globe: turn the heading by the local direction of north.
      const north = projection([here[0], Math.min(89.9, here[1] + 0.05)]) ?? [at[0], at[1] - 1];
      c.save();
      c.translate(at[0], at[1]);
      c.rotate(Math.atan2(north[0] - at[0], at[1] - north[1]) + (plane.heading ?? 0) / DEG);
      const shape = new Path2D("M0-13C-1.500-13-2.500-11-2.500-8.500V-3.500L-12.500 3V6L-2.500 3V8.500L-5.500 11V13L0 11.500 5.500 13V11L2.500 8.500V3L12.500 6V3L2.500-3.500V-8.500C2.500-11 1.500-13 0-13Z");
      c.lineWidth = 5;
      c.strokeStyle = "#0d1110";
      c.stroke(shape);
      if (estimated) {
        c.fillStyle = "#0d1110";
        c.fill(shape);
        c.lineWidth = 1.5;
        c.strokeStyle = "#deeade";
        c.stroke(shape);
      } else {
        c.fillStyle = "#deeade";
        c.fill(shape);
      }
      c.restore();
    }
  }, [from, to, plane, estimated, track, others, world]);

  const schedule = useCallback(() => {
    cancelAnimationFrame(pending.current);
    pending.current = requestAnimationFrame(paint);
  }, [paint]);

  useEffect(() => {
    schedule();
    const watch = new ResizeObserver(schedule);
    if (box.current) watch.observe(box.current);
    document.fonts?.ready.then(schedule);
    return () => {
      watch.disconnect();
      cancelAnimationFrame(pending.current);
    };
  }, [schedule]);

  /** Redraws roughly while the globe is being moved, then in full once it rests. */
  const move = useCallback(() => {
    moved.current = true;
    moving.current = true;
    setOffCentre(true);
    schedule();
    clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      moving.current = false;
      schedule();
    }, 160);
  }, [schedule]);
  useEffect(() => () => clearTimeout(settle.current), []);

  const zoom = useCallback(
    (by: number, x?: number, y?: number) => {
      const v = view.current;
      const el = canvas.current;
      if (!v || !el) return;
      const scale = Math.max(Math.min(el.clientWidth, el.clientHeight) * 0.35, Math.min(MAX_SCALE, v.scale * by));
      const cx = x ?? el.clientWidth / 2;
      const cy = y ?? el.clientHeight / 2;
      // Turn the globe so that what's under the pointer is in the middle of the
      // projection, where zooming keeps it in place.
      const p = geoOrthographic().rotate([-v.lon, -v.lat]).scale(v.scale).translate([v.x, v.y]);
      const under = p.invert?.([cx, cy]);
      const onGlobe = Math.hypot(cx - v.x, cy - v.y) < v.scale * 0.98;
      if (under && onGlobe && scale !== v.scale) {
        const q = geoOrthographic().rotate([-v.lon, -v.lat]).scale(scale).translate([0, 0])(under);
        if (q) view.current = { ...v, scale, x: cx - q[0], y: cy - q[1] };
      } else {
        view.current = { ...v, scale };
      }
      move();
    },
    [move],
  );

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const fingers = new Map<number, { x: number; y: number }>();
    const spot = (e: PointerEvent | WheelEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const down = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, spot(e));
    };
    const drag = (e: PointerEvent) => {
      const was = fingers.get(e.pointerId);
      const v = view.current;
      if (!was || !v) return;
      const now = spot(e);
      if (fingers.size === 1) {
        const dx = now.x - was.x;
        const dy = now.y - was.y;
        if (!dx && !dy) return;
        const turn = DEG / v.scale;
        view.current = {
          ...v,
          lon: v.lon - (dx * turn) / Math.max(0.2, Math.cos(v.lat / DEG)),
          lat: Math.max(-85, Math.min(85, v.lat + dy * turn)),
        };
        move();
      } else {
        const other = [...fingers].find(([id]) => id !== e.pointerId)![1];
        const before = Math.hypot(was.x - other.x, was.y - other.y);
        const after = Math.hypot(now.x - other.x, now.y - other.y);
        if (before > 0 && after > 0) zoom(after / before, (now.x + other.x) / 2, (now.y + other.y) / 2);
      }
      fingers.set(e.pointerId, now);
    };
    const up = (e: PointerEvent) => fingers.delete(e.pointerId);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const { x, y } = spot(e);
      zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0025)), x, y);
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", drag);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", drag);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("wheel", wheel);
    };
  }, [move, zoom]);

  const recentre = () => {
    moved.current = false;
    setOffCentre(false);
    schedule();
  };

  const button = "grid h-11 min-w-11 cursor-pointer place-items-center rounded-lg border border-line bg-surface/90 px-3 text-prose hover:bg-lift";
  return (
    <div ref={box} className="relative h-full w-full overflow-hidden">
      <canvas ref={canvas} role="img" aria-label={label} className="absolute inset-0 h-full w-full cursor-grab touch-none active:cursor-grabbing" />
      <div className="absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] flex gap-2 lg:bottom-4 lg:right-4 lg:top-auto">
        {offCentre && (
          <button type="button" onClick={recentre} className={`${button} text-sm`}>
            Recenter
          </button>
        )}
        <button type="button" onClick={() => zoom(1 / 1.6)} className={`${button} text-xl leading-none max-lg:hidden`} aria-label="Zoom out">
          −
        </button>
        <button type="button" onClick={() => zoom(1.6)} className={`${button} text-xl leading-none max-lg:hidden`} aria-label="Zoom in">
          +
        </button>
      </div>
    </div>
  );
}
