"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { airlineByCode } from "@/lib/airlines";
import type { Place } from "@/lib/flight";
import { add, CUTS, DOORS, findAirport, flights, grade, gradeLow, lateAt, months, ON_TIME, under, type FromAirport, type Grade, type HistoryIndex, type Tally } from "@/lib/history";
import RouteMap from "../RouteMap";
import { action, field, Out, select, Shell } from "../ui";

const LAYOVERS = [30, 40, 45, 50, 60, 75, 90, 105, 120];
const WALKS = [10, 20, 30, 40];
const FEW = 30;

/** Colours for how good a figure is. The words and numbers always say it too. */
const LOOK: Record<Grade, { text: string; label: string; bar: string; soft: string }> = {
  good: { text: "text-good", label: "bg-good/20 text-good", bar: "bg-good", soft: "bg-good/65" },
  fair: { text: "text-late", label: "bg-late/20 text-late", bar: "bg-late", soft: "bg-late/65" },
  poor: { text: "text-bad", label: "bg-bad/20 text-bad", bar: "bg-bad", soft: "bg-bad/65" },
};

const files = new Map<string, Promise<unknown>>();
/** Each file is fetched once; a failed one can be tried again. */
function load<T>(name: string): Promise<T> {
  let p = files.get(name);
  if (!p) {
    p = fetch(`/history/${name}.json`).then((r) => {
      if (!r.ok) throw new Error(`${r.status}`);
      return r.json();
    });
    p.catch(() => files.delete(name));
    files.set(name, p);
  }
  return p as Promise<T>;
}

const pct = (share: number) => (share > 0.995 && share < 1 ? ">99%" : share > 0 && share < 0.005 ? "<1%" : `${Math.round(share * 100)}%`);
const monthName = (m: number, y: number, long = false) => new Intl.DateTimeFormat("en-US", { month: long ? "long" : "short", year: "numeric", timeZone: "UTC" }).format(Date.UTC(y, m - 1));
const hourName = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
/** "4:00 to 4:59 PM" */
const hourSpan = (h: number) => `${h % 12 || 12}:00 to ${h % 12 || 12}:59 ${h < 12 ? "AM" : "PM"}`;
const airlineName = (code: string) => airlineByCode(code)?.name ?? code;

export default function History() {
  const params = useSearchParams();
  const [from, to] = [params.get("from") ?? "", params.get("to") ?? ""];
  const airline = params.get("airline") ?? "";
  const pick = (name: string, allowed: number[], otherwise: number) => {
    const n = Number(params.get(name));
    return allowed.includes(n) ? n : otherwise;
  };
  const layover = pick("layover", LAYOVERS, 0);
  const walk = pick("walk", WALKS, 20);
  const hour = /^\d{1,2}$/.test(params.get("hour") ?? "") ? Number(params.get("hour")) : null;

  const [index, setIndex] = useState<HistoryIndex | null>(null);
  const [data, setData] = useState<{ from: string; routes: FromAirport } | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);

  const known = Boolean(index && Object.hasOwn(index.airports, from) && Object.hasOwn(index.airports, to));
  useEffect(() => {
    let live = true;
    load<HistoryIndex>("index").then(
      (i) => live && setIndex(i),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [tries]);
  useEffect(() => {
    if (!known) return;
    let live = true;
    load<FromAirport>(from).then(
      (routes) => live && setData({ from, routes }),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [known, from, tries]);

  const go = (change: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(change)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    window.history.pushState(null, "", `?${next}`);
  };

  const place = (code: string): Place | null => {
    const a = index && Object.hasOwn(index.airports, code) ? index.airports[code] : null;
    return a && { code, name: a[0], city: a[1], lat: a[2], lon: a[3], tz: a[4], terminal: null, gate: null };
  };
  // The map redraws when these change, so keep them the same between renders.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const [a, b] = useMemo(() => [place(from), place(to)], [index, from, to]);
  const route = known && data?.from === from ? (Object.hasOwn(data.routes, to) ? data.routes[to] : {}) : null;

  return (
    <Shell here="/history" map={<RouteMap key={`${a?.code}-${b?.code}`} from={a} to={b} plane={null} estimated={false} track={null} label={a && b ? `Map of the route from ${a.city} to ${b.city}` : "Map of the world"} />}>
      <RouteForm key={`${from}-${to}`} from={from} to={to} index={index} onSearch={(f, t) => go({ from: f, to: t, ...(f === from && t === to ? {} : { airline: "", hour: "" }) })} />

      {failed && (
        <p role="alert" className="mt-5 text-bad">
          Couldn&apos;t load the flight records.{" "}
          <button
            className="cursor-pointer underline underline-offset-2"
            onClick={() => {
              setFailed(false);
              setTries(tries + 1);
            }}
          >
            Try again
          </button>
        </p>
      )}
      {!from && !to && !failed && <p className="mt-5 text-subtle">See how often a route within the US arrived on time over the past year, and whether your layover is long enough.</p>}
      {known && !route && !failed && <p className="mt-6 text-faint">Looking up {from} to {to}…</p>}
      {index && (from || to) && !known && <p className="mt-6 text-subtle">There are no records for that route. They only cover flights within the US.</p>}
      {route && Object.keys(route).length === 0 && (
        <p className="mt-6 text-subtle">
          No airline flew nonstop from {from} to {to} regularly between {span(index!)}.
        </p>
      )}
      {route && Object.keys(route).length > 0 && (
        <Results index={index!} from={a!} to={b!} route={route} airline={Object.hasOwn(route, airline) ? airline : ""} hour={hour} layover={layover} walk={walk} onChange={go} />
      )}

      <footer className="mt-8 text-xs leading-relaxed text-faint lg:mt-auto lg:pt-8">
        Records from the <Out href="https://www.transtats.bts.gov/ontime/">US Bureau of Transportation Statistics</Out>
        {index && <>, {span(index).replace(" and ", " to ")}</>}. Nonstop flights within the US only. Past flights are a guide, not a promise.
      </footer>
    </Shell>
  );
}

const span = (index: HistoryIndex) => {
  const all = months(index);
  return `${monthName(...all[0], true)} and ${monthName(...all[all.length - 1], true)}`;
};

function RouteForm({ from, to, index, onSearch }: { from: string; to: string; index: HistoryIndex | null; onSearch: (from: string, to: string) => void }) {
  const [text, setText] = useState({ from, to });
  const [error, setError] = useState<{ at: "from" | "to"; message: string } | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!index) return;
    const found = { from: "", to: "" };
    for (const at of ["from", "to"] as const) {
      const hit = findAirport(text[at], index.airports);
      if (typeof hit !== "string") {
        const typed = text[at].trim();
        setError({ at, message: hit ? `“${typed}” could be ${hit.slice(0, 6).map((c) => `${c} (${index.airports[c][0].replace(/ (International )?Airport$/, "")})`).join(", ")}. Enter one of those codes.` : `No US airport found for “${typed}”. These records only cover flights within the US.` });
        document.getElementById(at)?.focus();
        return;
      }
      found[at] = hit;
    }
    if (found.from === found.to) return setError({ at: "to", message: "Those are the same airport." });
    setError(null);
    setText(found);
    (document.activeElement as HTMLElement | null)?.blur();
    onSearch(found.from, found.to);
  };
  return (
    <form onSubmit={submit}>
      <div className="flex items-end gap-2">
        {(["from", "to"] as const).map((at) => (
          <div key={at} className="min-w-0 flex-1">
            <label htmlFor={at} className="mb-1 block text-sm text-subtle">
              {at === "from" ? "From" : "To"}
            </label>
            <input
              id={at}
              list="airports"
              value={text[at]}
              onChange={(e) => setText({ ...text, [at]: e.target.value })}
              placeholder={at === "from" ? "DCA" : "IAH"}
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint={at === "from" ? "next" : "search"}
              maxLength={60}
              aria-invalid={error?.at === at}
              aria-describedby={error?.at === at ? "route-error" : undefined}
              className={`${field} w-full`}
            />
          </div>
        ))}
        <button disabled={!index || !text.from.trim() || !text.to.trim()} className={action}>
          Check
        </button>
      </div>
      <datalist id="airports">
        {index &&
          Object.entries(index.airports).map(([code, a]) => (
            <option key={code} value={code}>
              {a[1]}, {a[0]}
            </option>
          ))}
      </datalist>
      {error && (
        <p id="route-error" role="alert" className="mt-2 text-sm text-bad">
          {error.message}
        </p>
      )}
    </form>
  );
}

function Results({ index, from, to, route, airline, hour: asked, layover, walk, onChange }: { index: HistoryIndex; from: Place; to: Place; route: FromAirport[string]; airline: string; hour: number | null; layover: number; walk: number; onChange: (c: Record<string, string>) => void }) {
  const shown = airline ? [route[airline]] : Object.values(route);
  const group = (kind: "h" | "m", key: number) => add(shown.map((r) => r[kind][key] ?? []));
  const day = add(shown.flatMap((r) => Object.values(r.h)));
  const hours = Array.from({ length: 24 }, (_, h) => ({ h, t: group("h", h) })).filter(({ t }) => flights(t) > 0);
  // Not every airline has a flight in every hour; without one, the whole day is shown.
  const hour = hours.some(({ h }) => h === asked) ? asked : null;
  const all = hour === null ? day : group("h", hour);
  const airlines = Object.keys(route)
    .map((code) => ({ code, year: flights(add(Object.values(route[code].h))), t: add(hour === null ? Object.values(route[code].h) : [route[code].h[hour] ?? []]) }))
    .sort((a, b) => b.year - a.year);
  const n = flights(all);

  const spare = layover - DOORS - walk;
  const measure = (t: Tally) => (layover ? under(t, spare) : under(t, ON_TIME));
  const what = layover ? `Made a ${layover} min layover` : "Arrived on time";
  const share = measure(all);
  const typical = lateAt(all, 0.5);
  const bad = lateAt(all, 0.9);
  const cuts = layover ? CUTS.layover : CUTS.onTime;
  // Too few flights to call it good or bad.
  const rated = n < FEW ? null : grade(share, cuts);
  const verdict = rated && (layover ? { good: "Good odds", fair: "Some risk", poor: "Risky" } : { good: "Good", fair: "Average", poor: "Poor" })[rated];
  const cancelled = (all[0] ?? 0) / n;
  const tone = (g: Grade) => (n < FEW ? "" : LOOK[g].text);
  const facts: [string, string, string?][] = [
    ["Typical arrival", typical === null ? "Over 3 hours late" : lateness(typical), typical !== null && typical <= -5 && n >= FEW ? "text-early" : tone(gradeLow(typical, 14, 29))],
    ["Worst 1 in 10", bad === null ? "Over 3 hours late" : bad > 0 ? `About ${bad}+ min late` : lateness(bad), tone(gradeLow(bad, 35, 60))],
    ["Cancelled", pct(cancelled), tone(gradeLow(Math.round(cancelled * 100), 1, 2))],
    ["Flights counted", n.toLocaleString("en-US")],
  ];

  return (
    <>
      <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3">
        <Pick label="Airline" value={airline} onPick={(v) => onChange({ airline: v })}>
          <option value="">All airlines</option>
          {airlines.map(({ code }) => (
            <option key={code} value={code}>
              {airlineName(code)}
            </option>
          ))}
        </Pick>
        <Pick label={`Leaves ${from.code}`} value={hour ?? ""} onPick={(v) => onChange({ hour: v })}>
          <option value="">Any time</option>
          {hours.map(({ h }) => (
            <option key={h} value={h}>
              {hourSpan(h)}
            </option>
          ))}
        </Pick>
        <Pick label={`Layover in ${to.code}`} value={layover || ""} onPick={(v) => onChange({ layover: v })} wide={!layover}>
          <option value="">No connection</option>
          {LAYOVERS.map((m) => (
            <option key={m} value={m}>
              {m} min
            </option>
          ))}
        </Pick>
        {layover > 0 && (
          <Pick label="Time to next gate" value={walk} onPick={(v) => onChange({ walk: v })}>
            {WALKS.map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </Pick>
        )}
      </div>

      <section className="mt-6 border-t border-line pt-5">
        <div className="flex items-center gap-3">
          <p className={`text-5xl font-semibold tracking-tight ${rated ? LOOK[rated].text : ""}`} style={{ fontVariantNumeric: "proportional-nums" }}>
            {pct(share)}
          </p>
          {rated && <span className={`rounded-md px-2.5 py-1 text-sm font-medium ${LOOK[rated].label}`}>{verdict}</span>}
        </div>
        <h2 className="mt-1 text-lg">{layover ? `would have made a ${layover} min layover` : "arrived on time"}</h2>
        <p className="mt-2 text-sm leading-relaxed text-faint">
          {!layover
            ? "On time means less than 15 minutes late at the gate, the US government's definition."
            : spare > 0
              ? `That means arriving less than ${spare} min late: ${layover} min, less ${walk} to get off and reach the gate, and ${DOORS} because doors close before departure.`
              : spare === 0
                ? `You'd have to arrive early: reaching the gate and doors closing ${DOORS} min before departure use up the whole ${layover} min.`
                : `You'd have to arrive over ${-spare} min early: reaching the gate and doors closing ${DOORS} min before departure take ${walk + DOORS} min.`}
          {layover > 0 && ` ${pct(under(all, ON_TIME))} arrived on time (less than 15 min late).`}
        </p>
        {hour !== null && (
          <p className="mt-2 text-sm text-subtle">
            For flights leaving {from.code} from {hourSpan(hour)}. Over the whole day it&apos;s {pct(measure(day))}.
          </p>
        )}
        {asked !== null && hour === null && <p className="mt-2 text-sm text-late">There are no {airline ? `${airlineName(airline)} ` : ""}flights at the time you picked, so this is for the whole day.</p>}
        {n < FEW && <p className="mt-2 text-sm text-late">Only {n} flights, so don&apos;t read much into this.</p>}
      </section>

      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-y border-line py-5">
        {facts.map(([k, v, colour]) => (
          <div key={k}>
            <dt className="text-sm text-faint">{k}</dt>
            <dd className={colour}>{v}</dd>
          </div>
        ))}
      </dl>

      <p className="mt-6 flex flex-wrap gap-x-4 gap-y-1 text-xs text-faint">
        {([["good", `${cuts[0]}% or more`], ["fair", `${cuts[1]} to ${cuts[0] - 1}%`], ["poor", `Under ${cuts[1]}%`]] as const).map(([g, text]) => (
          <span key={g} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={`size-2.5 rounded-sm ${LOOK[g].bar}`} />
            {text}
          </span>
        ))}
      </p>

      <Bars title="By scheduled departure time" first="Leaves" what={what} measure={measure} cuts={cuts} rows={hours.map(({ h, t }) => ({ name: hourName(h), full: hourSpan(h), t, on: h === hour }))} />
      <Bars title={hour === null ? "By month" : "By month, all departure times"} first="Month" what={what} measure={measure} cuts={cuts} rows={months(index).map(([m, y]) => ({ name: monthName(m, y), full: monthName(m, y, true), t: group("m", m) }))} />
      {!airline && airlines.length > 1 && <Bars title={hour === null ? "By airline" : `By airline, leaving ${hourSpan(hour)}`} first="Airline" what={what} measure={measure} cuts={cuts} rows={airlines.map(({ code, t }) => ({ name: airlineName(code), full: airlineName(code), t }))} />}
    </>
  );
}

const lateness = (min: number) => (min > 0 ? `${min} min late` : min < 0 ? `${-min} min early` : "Right on schedule");

function Pick({ label, value, onPick, wide, children }: { label: string; value: string | number; onPick: (v: string) => void; wide?: boolean; children: ReactNode }) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 text-sm text-subtle ${wide ? "col-span-2" : ""}`}>
      {label}
      <select value={value} onChange={(e) => onPick(e.target.value)} className={`${select} w-full`}>
        {children}
      </select>
    </label>
  );
}

/** A table whose middle column is a bar. Every number is written out, so nothing depends on seeing or hovering over the bars. */
function Bars({ title, first, what, rows, measure, cuts }: { title: string; first: string; what: string; rows: { name: string; full: string; t: Tally; on?: boolean }[]; measure: (t: Tally) => number; cuts: readonly [number, number] }) {
  const some = rows.map((r) => ({ ...r, n: flights(r.t) })).filter((r) => r.n > 0);
  if (!some.length) return null;
  return (
    <section className="mt-6">
      <table className="w-full table-fixed text-sm">
        <caption className="mb-2 text-left">
          <span className="text-base font-medium text-prose">{title}</span>
          <span className="block text-faint">{what}, and number of flights</span>
        </caption>
        <colgroup>
          <col className="w-[5.5rem]" />
          <col />
          <col className="w-14" />
        </colgroup>
        <thead className="sr-only">
          <tr>
            <th scope="col">{first}</th>
            <th scope="col">{what}</th>
            <th scope="col">Flights</th>
          </tr>
        </thead>
        <tbody>
          {some.map(({ name, full, t, n, on }) => {
            const share = measure(t);
            const look = LOOK[grade(share, cuts)];
            return (
              <tr key={full} className={`h-7 ${on ? "font-semibold" : ""}`}>
                <th scope="row" aria-label={on ? `${full}, your flight` : full} className={`truncate pr-2 text-left ${on ? "text-prose" : "font-normal text-subtle"}`}>
                  {name}
                </th>
                <td>
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1" aria-hidden="true">
                      <div className={`h-3 rounded-r ${n < FEW ? "bg-faint/40" : on ? look.bar : look.soft}`} style={{ width: `${share * 100}%` }} />
                    </div>
                    <span className="w-10 text-right">{pct(share)}</span>
                  </div>
                </td>
                <td className="text-right text-faint">{n.toLocaleString("en-US")}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {some.some((r) => r.n < FEW) && <p className="mt-2 text-xs text-faint">Grey bars have fewer than {FEW} flights, so they can swing a lot.</p>}
    </section>
  );
}
