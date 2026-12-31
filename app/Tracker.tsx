"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { arrival, delayMinutes, departure, estimatePosition, pickFlight, refreshDelay, type Flight, type FlightReply, type Moment, type Place, type Position } from "@/lib/flight";
import { dayShift, longDate, shortDate, span, time, zoneName } from "@/lib/format";
import { extend, GAP, type LonLat, type Track } from "@/lib/track";
import RouteMap from "./RouteMap";
import { onDay } from "@/lib/saved";
import { readCode, saveCode } from "./code";
import SaveFlight from "./SaveFlight";
import { action, field, Out, select, Shell } from "./ui";
import Unlock from "./Unlock";

const POSITION_EVERY = 15_000;

type Loaded = FlightReply & { number: string; at: number };
type Problem = { number: string; message: string; badCode?: boolean };

export default function Tracker() {
  const params = useSearchParams();
  const number = params.get("f") ?? "";
  const day = params.get("d") ?? "";
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [fix, setFix] = useState<{ callsign: string; position: Position | null; failed?: boolean } | null>(null);
  // The path: a recording from the server, carried on by the live positions seen since.
  const [recorded, setRecorded] = useState<{ flight: string; at: number; track: Track | null; source?: string } | null>(null);
  const [seen, setSeen] = useState<{ flight: string; points: { p: LonLat; at: number }[] } | null>(null);
  const asking = useRef<string | null>(null);
  const code = useRef<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(async (wanted: string) => {
    const turn = ++latest.current;
    code.current ??= readCode();
    const ask = () => fetch(`/api/flight?number=${encodeURIComponent(wanted)}`, { headers: code.current ? { "x-flights-code": code.current } : {} });
    try {
      let r = await ask();
      let badCode = false;
      if (r.status === 401) {
        badCode = true;
        code.current = null;
        saveCode(null);
        r = await ask();
      }
      const body = await r.json();
      if (turn !== latest.current) return;
      if (!r.ok) throw new Error(body.error);
      const reply = body as FlightReply;
      if (code.current && (reply.level === "full" || reply.paused)) saveCode(code.current);
      // If lookups were paused part-way, the times already on screen beat none at all.
      setLoaded((old) => (reply.paused && old?.number === wanted && old.level === "full" ? { ...old, paused: reply.paused } : { ...reply, number: wanted, at: Date.now() - reply.age }));
      setProblem(badCode ? { number: wanted, message: "That code isn't right.", badCode } : null);
    } catch (e) {
      if (turn !== latest.current) return;
      const offline = e instanceof TypeError || e instanceof SyntaxError;
      setProblem({ number: wanted, message: offline || !(e instanceof Error) ? "Couldn't reach the site. Check your connection and try again." : e.message });
    }
    setNow(Date.now());
  }, []);

  useEffect(() => {
    if (number) load(number);
  }, [number, load]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const data = loaded?.number === number ? loaded : null;
  const trouble = problem?.number === number ? problem : null;
  const waiting = Boolean(number) && !data && !trouble;
  const flight = useMemo(() => {
    if (!data) return null;
    return data.flights.find((f) => f.id === chosen) ?? (day ? onDay(data.flights, day) : null) ?? pickFlight(data.flights, data.at);
  }, [data, chosen, day]);

  // Ask again when this flight is due another look, but only while someone's looking.
  const tried = data?.at ?? 0;
  useEffect(() => {
    if (!flight || data?.level !== "full") return;
    let asked = 0;
    const check = () => {
      const now = Date.now();
      if (document.hidden || now - tried < refreshDelay(flight, now) || now - asked < 5 * 60_000) return;
      asked = now;
      load(number);
    };
    const t = setInterval(check, 20_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", check);
    };
  }, [flight, data?.level, tried, number, load]);

  // Follow the aircraft. Without times we can't tell whether it's flying, so just look.
  const callsign = flight && (flight.phase === "air" || flight.phase === "unknown") ? flight.callsign : null;
  const following = callsign && flight ? flight.id : null;
  useEffect(() => {
    if (!callsign || !following) return;
    let live = true;
    let next = 0;
    const look = async () => {
      if (!live || document.hidden || Date.now() < next) return;
      next = Date.now() + POSITION_EVERY - 1000;
      try {
        const r = await fetch(`/api/position?callsign=${encodeURIComponent(callsign)}`);
        if (!r.ok) throw new Error();
        const { position } = (await r.json()) as { position: Position | null };
        if (!position) next = Date.now() + 60_000;
        if (!live) return;
        setFix({ callsign, position });
        if (position) {
          const point = { p: [position.lon, position.lat] as LonLat, at: Date.parse(position.at) };
          setSeen((old) => (old?.flight !== following ? { flight: following, points: [point] } : point.at > old.points.at(-1)!.at + 5000 ? { ...old, points: [...old.points, point] } : old));
        }
      } catch {
        next = Date.now() + 25_000;
        // Keep the last fix; its age is shown, and it's dropped once it's old.
        if (live) setFix((old) => (old?.callsign === callsign ? old : { callsign, position: null, failed: true }));
      }
    };
    look();
    const t = setInterval(look, POSITION_EVERY);
    document.addEventListener("visibilitychange", look);
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", look);
    };
  }, [callsign, following]);

  // Fetch the recording once, then only to fill a gap (say, after the phone was asleep).
  const over = data?.level === "full" && (flight?.phase === "landed" || flight?.phase === "arrived");
  const hex = fix?.callsign === callsign ? fix?.position?.hex : undefined;
  const ready = Boolean(flight) && (over || (callsign !== null && fix?.callsign === callsign && !fix.failed));
  const base = recorded && recorded.flight === flight?.id ? recorded : null;
  const mine = seen && seen.flight === flight?.id ? seen : null;
  const lastSeen = mine?.points.at(-1)?.at ?? 0;
  const gap = Boolean(base && !over && now - base.at > 15 * 60_000 && mine && mine.points.length > 1 && lastSeen - mine.points.at(-2)!.at > GAP);
  useEffect(() => {
    if (!flight || !ready || (base && !gap) || asking.current === flight.id) return;
    const id = flight.id;
    asking.current = id;
    const q = new URLSearchParams({ callsign: flight.callsign, ...(hex && !over && { hex }), ...(data?.level === "full" && { id: id.split(" ")[0] }), ...(over && { over: "1" }) });
    fetch(`/api/track?${q}`, { headers: code.current ? { "x-flights-code": code.current } : {} })
      .then((r) => (r.ok ? (r.json() as Promise<{ track: Track | null; source?: string }>) : { track: null, source: undefined }))
      .catch(() => ({ track: null, source: undefined }))
      .then(({ track, source }) => {
        if (asking.current === id) asking.current = null;
        setRecorded((old) => ({ flight: id, at: Date.now(), ...(track || old?.flight !== id ? { track, source } : { track: old.track, source: old.source }) }));
      });
  }, [flight, ready, base, gap, hex, over, data?.level]);
  const track = useMemo(() => {
    const t = (mine?.points ?? []).reduce<Track | null>((t, { p, at }) => extend(t, p, at), base?.track ?? null);
    return t && t.reports > 1 ? t : null;
  }, [base, mine]);

  const looked = Boolean(callsign && fix?.callsign === callsign);
  const heard = looked && fix?.position && now - Date.parse(fix.position.at) < 5 * 60_000 ? fix.position : null;
  const guess = flight && !heard && looked ? estimatePosition(flight, now) : null;
  const plane = heard ?? guess;

  const search = (typed: string) => {
    const f = typed.trim().toUpperCase().replace(/\s+/g, " ");
    if (!f) return;
    setChosen(null);
    if (f === number) load(f);
    else window.history.pushState(null, "", `?f=${encodeURIComponent(f)}`);
  };

  const label = flight ? `Map of ${flight.ident}${flight.from && flight.to ? ` from ${flight.from.city || flight.from.code} to ${flight.to.city || flight.to.code}` : ""}` : "Map of the world";

  return (
    <Shell
      here="/"
      map={<RouteMap key={`${flight?.from?.code}-${flight?.to?.code}`} from={flight?.from ?? null} to={flight?.to ?? null} plane={plane} estimated={!heard} track={track?.stretches ?? null} label={label} />}
    >
        <SearchForm key={number} initial={number} busy={waiting} onSearch={search} />

        {!number && (
          <p className="mt-5 text-subtle">Enter a flight number to see its times, delays, gates and where the plane is right now.</p>
        )}
        {waiting && <p className="mt-6 text-faint">Looking up {number}…</p>}
        {trouble && !trouble.badCode && (
          <p role="alert" className="mt-5 text-bad">
            {trouble.message}
            {data && " Showing the last update."}
          </p>
        )}
        {data && !flight && (
          <p className="mt-6 text-subtle">
            {data.level === "full" ? `No flights numbered ${number} from the past two days or the next two. Check the number and try again.` : `Can't find ${number} in the air right now.${data.locked ? " Unlock to see its schedule." : ""}`}
          </p>
        )}

        {data && flight && (
          <>
            {data.flights.length > 1 && <Dates flights={data.flights} flight={flight} now={now} onPick={setChosen} />}
            <Details flight={flight} now={now} heard={heard} guessed={Boolean(guess)} looked={looked} failed={Boolean(looked && fix?.failed)} locked={data.locked} />
            {data.level === "full" && !data.viewer && <SaveFlight key={flight.id} flight={flight} saved={Boolean(day) && onDay([flight], day) !== null} />}
          </>
        )}

        {data?.paused && (
          <p role="status" className="mt-6 border-t border-line pt-4 text-sm text-late">
            {data.paused}
          </p>
        )}
        {data?.locked && (
          <Unlock
            what="This flight's route, times, delays and gates are locked."
            wrong={Boolean(trouble?.badCode)}
            onCode={(c) => {
              code.current = c;
              return load(number);
            }}
          />
        )}
        {data && flight && data.level === "basic" && !data.locked && !data.paused && (
          <p className="mt-6 border-t border-line pt-4 text-sm text-faint">{data.viewer ? "Your view code shows times and gates for the flights shared with you, on My flights." : "The schedule, delays and gates aren't set up on this site yet."}</p>
        )}

        <footer className="mt-8 text-xs text-faint lg:mt-auto lg:pt-8">
          {data?.level === "full" && (
            <dl className="mb-3 grid grid-cols-2 gap-2">
              <Tile name="Last updated">{span(now - data.at) === "0 min" ? "Just now" : `${span(now - data.at)} ago`}</Tile>
              {data.spending && (
                <Tile name="FlightAware this month">
                  ${data.spending.used.toFixed(2)} <span className="text-sm font-normal text-faint">of ${data.spending.limit.toFixed(2)}</span>
                  <span aria-hidden="true" className="mt-2 block h-1 overflow-hidden rounded-full bg-line">
                    <span className={`block h-full rounded-full ${data.spending.used > data.spending.limit * 0.8 ? "bg-late" : "bg-good"}`} style={{ width: `${Math.min(100, (data.spending.used / data.spending.limit) * 100)}%` }} />
                  </span>
                </Tile>
              )}
            </dl>
          )}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            {data?.level === "full" && (
              <>
                <dt>Times and gates</dt>
                <dd className="text-right">
                  <Out href="https://www.flightaware.com">FlightAware</Out>
                </dd>
              </>
            )}
            <dt>Live position</dt>
            <dd className="text-right">
              <Out href="https://adsb.fi">adsb.fi</Out>, <Out href="https://adsb.lol">adsb.lol</Out>
            </dd>
            {track && (
              <>
                <dt>Path flown</dt>
                <dd className="text-right">
                  {track.reports.toLocaleString("en-US")} position reports{base?.track && base.source ? `, ${base.source}` : ""}
                </dd>
              </>
            )}
          </dl>
        </footer>
    </Shell>
  );
}

const Tile = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="rounded-lg border border-line bg-surface px-3 py-2.5">
    <dt>{name}</dt>
    <dd className="mt-0.5 text-base font-semibold text-prose">{children}</dd>
  </div>
);

function SearchForm({ initial, busy, onSearch }: { initial: string; busy: boolean; onSearch: (s: string) => void }) {
  const [text, setText] = useState(initial);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur(); // puts a phone's keyboard away
    onSearch(text);
  };
  return (
    <form onSubmit={submit} className="flex gap-2">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Flight number"
        placeholder="Flight number, like UA1"
        autoCapitalize="characters"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        maxLength={40}
        className={field}
      />
      <button disabled={busy || !text.trim()} className={action}>
        Track
      </button>
    </form>
  );
}

function Dates({ flights, flight, now, onPick }: { flights: Flight[]; flight: Flight; now: number; onPick: (id: string) => void }) {
  const options = flights
    .map((f) => ({ f, at: departure(f).scheduled ?? departure(f).latest }))
    .filter((o): o is { f: Flight; at: string } => o.at !== null)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const routes = new Set(options.map(({ f }) => `${f.from?.code}${f.to?.code}`));
  return (
    <>
    {routes.size > 1 && <p className="mt-4 text-sm text-late">This number is used for more than one flight. Check that yours is picked.</p>}
    <label className="mt-4 flex items-center gap-3 text-sm text-subtle">
      {routes.size > 1 ? "Flight" : "Date"}
      <select value={flight.id} onChange={(e) => onPick(e.target.value)} className={`${select} flex-1`}>
        {options.map(({ f, at }) => (
          <option key={f.id} value={f.id}>
            {shortDate(at, f.from?.tz ?? "UTC", now)}, {time(at, f.from?.tz ?? "UTC")}
            {routes.size > 1 && ` · ${f.from?.code} to ${f.to?.code ?? "?"}`}
          </option>
        ))}
      </select>
    </label>
    </>
  );
}

const lateness = (m: Moment) => {
  const d = delayMinutes(m);
  if (d === null) return null;
  if (d >= 5) return { text: `${span(d * 60_000)} late`, tone: d >= 15 ? "text-late" : "text-subtle" };
  if (d <= -5) return { text: `${span(-d * 60_000)} early`, tone: "text-good" };
  return { text: "On time", tone: "text-good" };
};

function headline(f: Flight, now: number, heard: Position | null, looked: boolean, failed: boolean): { title: string; tone: string; note: string } {
  const until = (m: Moment, verb: string, past: string) => {
    if (!m.latest) return "";
    const left = Date.parse(m.latest) - now;
    return left > 30_000 ? `${verb} in ${span(left)}` : past;
  };
  const dep = lateness(departure(f));
  const arr = lateness(arrival(f));
  switch (f.phase) {
    case "cancelled":
      return { title: "Cancelled", tone: "text-bad", note: "" };
    case "arrived":
      return { title: "Arrived", tone: arr?.tone ?? "text-good", note: arr?.text ?? "" };
    case "landed":
      return { title: "Landed", tone: arr?.tone ?? "text-good", note: arr ? arr.text : "" };
    case "air":
      return { title: until(f.on, "Lands", "Landing"), tone: arr?.tone ?? "text-good", note: arr?.text ?? "In the air" };
    case "taxiing":
      return { title: "Left the gate", tone: dep?.tone ?? "text-good", note: until(f.off, "Takes off", "Take-off soon") };
    case "scheduled": {
      const late = (delayMinutes(departure(f)) ?? 0) >= 15;
      return { title: late ? `Delayed ${span(delayMinutes(departure(f))! * 60_000)}` : "On time", tone: late ? "text-late" : "text-good", note: until(departure(f), "Departs", "Due to leave") };
    }
    default:
      if (failed && !heard) return { title: "Live position unavailable", tone: "text-subtle", note: "Trying again shortly." };
      return heard
        ? { title: "In the air now", tone: "text-good", note: "" }
        : { title: looked ? "Not seen in the air" : "Looking for the plane…", tone: "text-subtle", note: looked ? "It may be on the ground, or out of range of live tracking." : "" };
  }
}

function Details({ flight: f, now, heard, guessed, looked, failed, locked }: { flight: Flight; now: number; heard: Position | null; guessed: boolean; looked: boolean; failed: boolean; locked: boolean }) {
  const { title, tone, note } = headline(f, now, heard, looked, failed);
  const dep = departure(f);
  const arr = arrival(f);
  const day = dep.scheduled ?? dep.latest;
  const shift = dep.latest && arr.latest && f.from && f.to ? dayShift(dep.latest, f.from.tz, arr.latest, f.to.tz) : 0;
  const airborne = f.off.latest && f.on.latest ? Date.parse(f.on.latest) - Date.parse(f.off.latest) : 0;

  const facts: [string, ReactNode][] = [];
  if (airborne > 0) facts.push(["Time in the air", span(airborne)]);
  if (heard?.altitude != null) facts.push(["Altitude", `${heard.altitude.toLocaleString("en-US")} ft`]);
  if (heard?.speed != null) facts.push(["Speed", `${Math.round(heard.speed * 1.15078)} mph`]);
  if (f.aircraft) facts.push(["Aircraft", f.aircraft]);

  return (
    <div className="mt-6">
      <p className="text-subtle">
        <span className="font-semibold text-prose">{f.ident}</span>
        {f.airline && ` ${f.airline}`}
        {f.operatedAs && `, flown as ${f.operatedAs}`}
        {day && f.from && ` · ${longDate(day, f.from.tz)}`}
      </p>
      <div aria-live="polite">
        <h1 className={`mt-1 text-3xl font-semibold tracking-tight ${tone}`}>{title}</h1>
        {note && <p className="mt-1 text-subtle">{note}</p>}
        {f.diverted && <p className="mt-1 text-late">Diverted from its planned destination</p>}
      </div>

      <div className={`mt-6 border-line ${f.from || f.to ? "border-t" : ""}`}>
        <Stop place={f.from} moment={dep} verb="Departs" done="Departed" cancelled={f.phase === "cancelled"} />
        <Stop place={f.to} moment={arr} verb="Arrives" done="Arrived" shift={shift} baggage={f.baggage} cancelled={f.phase === "cancelled"} />
      </div>

      {f.phase !== "cancelled" && <Steps flight={f} />}

      {facts.length > 0 && f.phase !== "cancelled" && (
        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3 lg:grid-cols-2">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt className="text-sm text-faint">{k}</dt>
              <dd className="mt-0.5">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {f.phase === "unknown" && heard && !locked && <p className="mt-5 text-sm text-faint">Without FlightAware there&apos;s no reliable way to tell its route.</p>}
      {guessed && <p className="mt-5 text-sm text-faint">There&apos;s no live signal from this plane right now, so its place on the map is estimated from the schedule.</p>}
    </div>
  );
}

/** The flight's four moments, gate to gate, ticked off as they happen. */
function Steps({ flight: f }: { flight: Flight }) {
  const steps = (
    [
      [f.out, f.from, "Left the gate", "Leaves the gate"],
      [f.off, f.from, "Took off", "Takes off"],
      [f.on, f.to, "Landed", "Lands"],
      [f.in, f.to, "Arrived at the gate", "Arrives at the gate"],
    ] as const
  ).filter(([m, place]) => m.latest && place);
  if (!steps.length) return null;
  const last = steps.findLastIndex(([m]) => m.happened);
  return (
    <section className="border-b border-line py-5">
      <h2 className="sr-only">Gate to gate</h2>
      <ol>
        {steps.map(([m, place, done, due], i) => (
          <li key={done} className="relative flex items-baseline gap-3 pb-4 last:pb-0">
            {i < steps.length - 1 && <span aria-hidden="true" className={`absolute left-[5px] top-4 h-full w-0.5 ${i < last ? "bg-good" : "bg-line"}`} />}
            <span aria-hidden="true" className={`relative top-0.5 size-3 shrink-0 rounded-full border-2 ${i <= last ? "border-good bg-good" : "border-faint bg-canvas"}`} />
            <span className={`flex-1 ${m.happened ? "" : "text-subtle"}`}>{i <= last ? done : due}</span>
            <span>
              {time(m.latest!, place!.tz)} {!m.happened && <span className="text-sm text-faint">est.</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Stop({ place, moment, verb, done, shift = 0, baggage, cancelled }: { place: Place | null; moment: Moment; verb: string; done: string; shift?: number; baggage?: string | null; cancelled: boolean }) {
  if (!place) return null;
  const late = lateness(moment);
  const changed = moment.scheduled && moment.latest && time(moment.scheduled, place.tz) !== time(moment.latest, place.tz);
  const spots = [place.terminal && `Terminal ${place.terminal}`, place.gate && `Gate ${place.gate}`, baggage && `Baggage claim ${baggage}`].filter(Boolean);
  return (
    <section className="border-b border-line py-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold leading-8">{place.code}</h2>
          <p className="text-sm text-subtle">{place.city || place.name}</p>
        </div>
        {moment.latest && (
          <div className="shrink-0 text-right">
            <p className={`text-2xl font-semibold leading-8 ${cancelled ? "text-faint line-through" : ""}`}>
              <span className="sr-only">{moment.happened ? done : verb} </span>
              {time(moment.latest, place.tz)}
              {shift !== 0 && (
                <span className="ml-1 align-top text-sm text-subtle">
                  {shift > 0 ? "+" : "−"}
                  {Math.abs(shift)}
                  <span className="sr-only"> day</span>
                </span>
              )}
            </p>
            {!cancelled && (
              <p className="text-sm text-faint">
                {changed ? <>Scheduled {time(moment.scheduled!, place.tz)}</> : zoneName(moment.latest, place.tz)}
                {late && late.text !== "On time" && <span className={late.tone}> · {late.text}</span>}
              </p>
            )}
          </div>
        )}
      </div>
      {moment.latest && !cancelled && <p className={`mt-3 ${spots.length ? "font-medium" : "text-sm text-faint"}`}>{spots.length ? spots.join(" · ") : "Gate not posted yet"}</p>}
    </section>
  );
}
