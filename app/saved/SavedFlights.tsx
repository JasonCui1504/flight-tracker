"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { arrival, departure, type Flight } from "@/lib/flight";
import { daysUntil, span, time } from "@/lib/format";
import { FLIGHT_COST, punctuality, trackerLink, upcoming, type Leg, type Punctuality, type Saved, type SavedReply, type SaveReply, type Spending } from "@/lib/saved";
import { alertState, startAlerts, stopAlerts, type AlertState } from "../alerts";
import { api, ApiError, readCode, saveCode } from "../code";
import RouteMap from "../RouteMap";
import { action, field, Meter, Out, Shell, Tile } from "../ui";
import Unlock from "../Unlock";

const dayName = (date: string) => new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(Date.parse(`${date}T00:00:00Z`));

/** Today, as this device's calendar has it. */
const today = () => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

export default function SavedFlights() {
  const [data, setData] = useState<SavedReply | null>(null);
  const [trouble, setTrouble] = useState<{ message: string; status: number } | null>(null);
  const [wrong, setWrong] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // A shared link ends in #code=…, which browsers keep to themselves. A code already on this device goes first.
  const shared = useRef<string | null>(null);

  const load = useCallback(async () => {
    const fromLink = new URLSearchParams(location.hash.slice(1)).get("code");
    if (fromLink) {
      shared.current = fromLink;
      window.history.replaceState(null, "", location.pathname);
    }
    try {
      if (shared.current && !readCode()) saveCode(shared.current);
      const ask = () => api<SavedReply>("saved");
      setData(
        await ask().catch((e) => {
          if (!(e instanceof ApiError && e.status === 401 && shared.current && shared.current !== readCode())) throw e;
          saveCode(shared.current);
          return ask();
        }),
      );
      setTrouble(null);
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 401 && readCode()) {
        saveCode(null);
        shared.current = null;
        setData(null);
        setWrong(true);
      }
      setTrouble({ message: e instanceof Error ? e.message : "Something went wrong.", status });
    }
    setNow(Date.now());
  }, []);

  useEffect(() => {
     
    load();
    const again = () => !document.hidden && load();
    const t = setInterval(again, 60_000);
    document.addEventListener("visibilitychange", again);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", again);
    };
  }, [load]);

  // Every flight still to come is on the map, the next one brightest.
  const coming = useMemo(() => (data?.flights ?? []).flatMap(({ flight: f }) => (f && f.phase !== "arrived" && f.phase !== "cancelled" ? [f] : [])), [data]);
  const next = coming[0] ?? null;
  const others = useMemo(() => coming.slice(1), [coming]);
  // The first box that isn't over yet, even if its times aren't known.
  const first = data?.flights.find(({ flight: f }) => f?.phase !== "arrived" && f?.phase !== "cancelled")?.id;
  const locked = trouble?.status === 401;

  return (
    <Shell here="/saved" map={<RouteMap key={coming.map((f) => `${f.from?.code}-${f.to?.code}`).join()} from={next?.from ?? null} to={next?.to ?? null} plane={null} estimated={false} track={null} others={others} label={next ? `Map of your upcoming flights: ${coming.map((f) => `${f.from?.code} to ${f.to?.code}`).join(", ")}` : "Map of the world"} />}>
      <h1 className="sr-only">My flights</h1>
      {!data && !trouble && <p className="mt-2 text-faint">Loading your flights…</p>}
      {trouble && !locked && (
        <p role="alert" className="mt-2 text-bad">
          {trouble.message}
        </p>
      )}
      {locked && (
        <Unlock
          what="Your saved flights are locked."
          wrong={wrong}
          onCode={async (c) => {
            setWrong(false);
            saveCode(c);
            await load();
          }}
        />
      )}
      {data && !locked && (
        <>
          {data.viewer ? <p className="text-sm text-subtle">Shared with you, to view only. Tap a flight to follow it.</p> : <AddFlight onAdded={load} />}
          {data.paused && <p className="mt-4 text-sm text-late">{data.paused}</p>}
          {data.flights.length === 0 ? (
            <p className="mt-6 text-subtle">{data.viewer ? "There are no upcoming flights right now." : "No flights saved yet. Add one above and it stays here until a day after it lands."}</p>
          ) : (
            <ul className="mt-5 flex flex-col gap-3">
              {data.flights.map((s) => (
                <Card key={s.id} saved={s} next={s.id === first} now={now} onRemoved={data.viewer ? null : load} />
              ))}
            </ul>
          )}
          {!data.viewer && (
            <>
              <Alerts ready={data.alerts} timer={data.timer} />
              <Share />
              {data.spending && <SpendingBoard spending={data.spending} flights={data.flights} />}
            </>
          )}
        </>
      )}
    </Shell>
  );
}

function AddFlight({ onAdded }: { onAdded: () => Promise<void> }) {
  const [number, setNumber] = useState("");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [choose, setChoose] = useState<Leg[] | null>(null);
  const save = async (from?: string) => {
    setBusy(true);
    setError("");
    try {
      const reply = await api<SaveReply>("saved", "POST", { number, date, from });
      setChoose(reply.choose ?? null);
      if (reply.choose) return setBusy(false);
      setNumber("");
      setDate("");
      await onAdded();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save it. Try again.");
    }
    setBusy(false);
  };
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <label className="flex min-w-0 flex-col gap-1 text-sm text-subtle">
          Flight number
          <input value={number} onChange={(e) => (setNumber(e.target.value), setChoose(null))} placeholder="UA1450" autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} maxLength={40} className={`${field} w-full flex-none`} />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm text-subtle">
          Day it leaves
          <input type="date" value={date} min={today()} onChange={(e) => (setDate(e.target.value), setChoose(null))} className={`${field} w-full flex-none appearance-none`} suppressHydrationWarning />
        </label>
      </div>
      <button disabled={busy || !number.trim() || !date} className={`${action} mt-3 w-full`}>
        {busy ? "Saving…" : "Save flight"}
      </button>
      {choose && <Legs legs={choose} busy={busy} onPick={save} />}
      {error && (
        <p role="alert" className="mt-2 text-sm text-bad">
          {error}
        </p>
      )}
    </form>
  );
}

/** One number's flights on one day, to pick the right one. */
function Legs({ legs, now, busy, onPick }: { legs: Leg[]; now?: string; busy: boolean; onPick: (from: string) => void }) {
  return (
    <div role="group" aria-label="Which flight is yours?" className="mt-3">
      <p className="text-sm text-subtle">This number has {legs.length} flights that day. Which is yours?</p>
      <div className="mt-2 flex flex-col gap-2">
        {legs.map((l) => (
          <button key={`${l.from}${l.leaves}`} type="button" disabled={busy} aria-pressed={now ? l.from === now : undefined} onClick={() => onPick(l.from)} className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-sm hover:bg-lift disabled:opacity-60 ${l.from === now ? "border-good" : "border-line"}`}>
            <span className="font-semibold">
              {l.from} <span className="font-normal text-faint">to</span> {l.to}
            </span>
            <span className="text-subtle">
              {time(l.leaves, l.fromTz)}
              {l.arrives && ` to ${time(l.arrives, l.toTz)}`}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** What it's doing now. How punctual it is has its own label. */
function status(f: Flight, now: number): string {
  const at = (iso: string | null, place: Flight["from"]) => (iso && place ? time(iso, place.tz) : "");
  switch (f.phase) {
    case "cancelled":
      return "Check with the airline";
    case "arrived":
      return `At the gate since ${at(f.in.latest, f.to)}`;
    case "landed":
      return `Landed at ${at(f.on.latest, f.to)}`;
    case "air":
      return `In the air, lands about ${at(f.on.latest, f.to)}`;
    case "taxiing":
      return `Left the gate at ${at(f.out.latest, f.from)}`;
  }
  const leaves = departure(f).latest;
  return leaves && f.from ? upcoming(Date.parse(leaves) - now, daysUntil(leaves, f.from.tz, now)) : upcoming(0, 0);
}

/** Box and label colours. */
const LOOK: Record<Punctuality | "none", { box: string; label: string }> = {
  ontime: { box: "border-good/35 bg-good/10", label: "bg-good/20 text-good" },
  late: { box: "border-late/45 bg-late/10", label: "bg-late/20 text-late" },
  early: { box: "border-early/45 bg-early/10", label: "bg-early/20 text-early" },
  cancelled: { box: "border-bad/45 bg-bad/10", label: "bg-bad/20 text-bad" },
  none: { box: "border-line bg-surface", label: "" },
};

function Card({ saved: s, next, now, onRemoved }: { saved: Saved; next: boolean; now: number; onRemoved: (() => Promise<void>) | null }) {
  const [busy, setBusy] = useState(false);
  const f = s.flight;
  const dep = f && departure(f);
  const arr = f && arrival(f);
  const near = Date.parse(`${s.date}T00:00:00Z`) - now < 2 * 86_400_000;
  const about = f ? status(f, now) : near ? "Times aren't posted yet" : "Times appear about two days before";
  const timing = f && punctuality(f);
  const look = LOOK[timing?.is ?? "none"];
  const underway = f && ["taxiing", "air", "landed"].includes(f.phase);
  const remove = async () => {
    setBusy(true);
    await api(`saved?id=${encodeURIComponent(s.id)}`, "DELETE").catch(() => {});
    await onRemoved?.();
    setBusy(false);
  };
  // Some numbers have several flights a day. Until that's ruled out, the route can be changed.
  const [choose, setChoose] = useState<Leg[] | null>(null);
  const [note, setNote] = useState("");
  const route = async (from?: string) => {
    setBusy(true);
    setNote("");
    try {
      const reply = await api<SaveReply>("saved", "PATCH", { id: s.id, from });
      const only = reply.choose?.length === 1;
      setChoose(only ? null : (reply.choose ?? null));
      if (only) setNote("This is its only flight that day.");
      if (from) await onRemoved?.();
    } catch (e) {
      setNote(e instanceof Error ? e.message : "That didn't work. Try again.");
    }
    setBusy(false);
  };
  const changeable = onRemoved && f?.phase === "scheduled" && s.legs !== 1;
  const body = (
    <>
      {next && <p className="mb-1 text-xs font-semibold text-good">{underway ? "In progress" : "Next flight"}</p>}
      <p className="text-sm text-subtle">
        <span className="font-semibold text-prose">{s.ident}</span> · {dayName(s.date)}
      </p>
      {f?.from && f.to && (
        <p className="mt-1 text-xl font-semibold">
          {f.from.code} <span className="font-normal text-faint">to</span> {f.to.code}
        </p>
      )}
      {f && dep?.latest && arr?.latest && f.from && f.to && (
        <p className="mt-0.5 text-sm text-subtle">
          {time(dep.latest, f.from.tz)} to {time(arr.latest, f.to.tz)}
          {f.from.gate && `, Gate ${f.from.gate}`}
        </p>
      )}
      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-subtle">
        {timing && <span className={`rounded-md px-2 py-0.5 font-medium ${look.label}`}>{timing.text}</span>}
        {about}
      </p>
    </>
  );
  return (
    <li className={`rounded-xl border ${look.box} ${next ? "my-1 ring-2 ring-good ring-offset-2 ring-offset-canvas" : ""}`}>
      <div className="flex">
        {near ? (
          <Link href={trackerLink(s)} className="min-w-0 flex-1 rounded-xl p-4 hover:bg-prose/5">
            {body}
          </Link>
        ) : (
          <div className="min-w-0 flex-1 p-4">{body}</div>
        )}
        {onRemoved && (
          <button onClick={remove} disabled={busy} aria-label={`Remove ${s.ident} on ${dayName(s.date)}`} className="shrink-0 cursor-pointer self-start px-4 py-4 text-sm text-faint hover:text-prose disabled:opacity-60">
            Remove
          </button>
        )}
      </div>
      {(changeable || note) && (
        <div className="px-4 pb-3">
          {changeable && !choose && (
            <button onClick={() => route()} disabled={busy} className="-ml-2 min-h-9 cursor-pointer rounded-md px-2 text-sm text-faint underline underline-offset-2 hover:text-prose disabled:opacity-60">
              {s.legs && s.legs > 1 && !s.from ? `${s.ident} has ${s.legs} flights that day. Check yours` : s.from ? "Change route" : "Wrong route?"}
            </button>
          )}
          {choose && <Legs legs={choose} now={f?.from?.code} busy={busy} onPick={route} />}
          {note && (
            <p role="status" className="mt-1 text-sm text-subtle">
              {note}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

const dollars = (n: number) => `$${n.toFixed(2)}`;

/** What FlightAware has cost this month, and what's still to come. */
function SpendingBoard({ spending: { used, limit, resets }, flights }: { spending: Spending; flights: Saved[] }) {
  const ahead = flights.filter((s) => s.date < resets && s.flight?.phase !== "arrived" && s.flight?.phase !== "cancelled").length;
  return (
    <section className="mt-6 border-t border-line pt-5">
      <h2 className="font-medium">FlightAware spending</h2>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs text-faint">
        <Tile name="Used this month">
          {used === null ? (
            "Can't tell now"
          ) : (
            <>
              {dollars(used)} <span className="text-sm font-normal text-faint">of {dollars(limit)}</span>
              <Meter used={used} limit={limit} />
            </>
          )}
        </Tile>
        <Tile name="Left before it stops">{used === null ? "Can't tell now" : dollars(Math.max(0, limit - used))}</Tile>
        <Tile name="Saved flights this month">{ahead ? `About ${dollars(ahead * FLIGHT_COST)} for ${ahead}` : "None to come"}</Tile>
        <Tile name="Starts over">{dayName(resets)}</Tile>
      </dl>
      <p className="mt-3 text-xs leading-relaxed text-faint">
        The site stops itself at {dollars(limit)}, inside FlightAware&apos;s free $5. The figure can be 10 minutes behind. <Out href="https://www.flightaware.com/aeroapi/portal/">Check it at FlightAware</Out>
      </p>
    </section>
  );
}

/** Alerts for this phone or computer. */
function Alerts({ ready, timer }: { ready: boolean; timer: SavedReply["timer"] }) {
  const [state, setState] = useState<AlertState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    alertState().then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, []);
  const flip = async () => {
    setBusy(true);
    setError("");
    try {
      setState(state === "on" ? await stopAlerts() : await startAlerts());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "This browser couldn't switch alerts on. Try again.");
    }
    setBusy(false);
  };
  const help: Record<AlertState, string> = {
    on: "This device hears when your saved flights leave the gate, take off, land and arrive, and about delays, gate changes and cancellations.",
    off: "Hear when your saved flights leave the gate, take off, land and arrive, even with this page closed.",
    blocked: "Alerts are blocked for this site. Allow notifications for it in your device's settings, then come back.",
    install: "To get alerts on an iPhone or iPad, open this page in Safari, tap Share, then Add to Home Screen. Open Flights from there and switch alerts on.",
    unsupported: "This browser can't show alerts.",
  };
  return (
    <section className="mt-8 border-t border-line pt-5">
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-medium">Alerts on this device</h2>
        {ready && (state === "on" || state === "off") && (
          <button role="switch" aria-checked={state === "on"} aria-label="Alerts on this device" onClick={flip} disabled={busy} className={`relative h-8 w-14 shrink-0 cursor-pointer rounded-full border transition-colors disabled:opacity-60 ${state === "on" ? "border-good bg-good" : "border-faint bg-surface"}`}>
            <span className={`absolute top-1 size-[22px] rounded-full transition-[left] ${state === "on" ? "left-7 bg-canvas" : "left-1 bg-subtle"}`} />
          </button>
        )}
      </div>
      <p className="mt-2 text-sm leading-relaxed text-faint">{ready ? state && help[state] : "Alerts aren't set up yet. Add CRON_SECRET in Vercel and in GitHub, then redeploy."}</p>
      {ready &&
        timer !== null &&
        (timer === "never" ? (
          <p className="mt-2 text-sm text-late">The background check hasn&apos;t run yet, so alerts only come while this page is open. It needs CRON_SECRET in GitHub too.</p>
        ) : timer > 60 * 60_000 ? (
          <p className="mt-2 text-sm text-late">The background check hasn&apos;t reached the site for {span(timer)}, so alerts may only come while this page is open.</p>
        ) : (
          state === "on" && <p className="mt-2 text-sm text-faint">Last background check: {timer < 60_000 ? "just now" : `${span(timer)} ago`}</p>
        ))}
      {error && (
        <p role="alert" className="mt-2 text-sm text-bad">
          {error}
        </p>
      )}
    </section>
  );
}

/** A code for someone else, to see these flights but not change them. */
function Share() {
  const [code, setCode] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    let live = true;
    api<{ code: string | null }>("share").then(
      (r) => live && setCode(r.code),
      () => live && setCode(null),
    );
    return () => {
      live = false;
    };
  }, []);
  const change = async (method: "POST" | "DELETE") => {
    setBusy(true);
    setNote("");
    try {
      setCode((await api<{ code: string | null }>("share", method)).code);
      if (method === "DELETE") setNote("Sharing is off. The old code no longer works.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "That didn't work. Try again.");
    }
    setBusy(false);
  };
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNote(`${what} copied`);
    } catch {
      setNote("Couldn't copy it. Press and hold the code to copy it yourself.");
    }
  };
  const small = "h-11 cursor-pointer rounded-lg border border-line bg-surface px-4 text-sm font-medium hover:bg-lift disabled:opacity-60";
  return (
    <section className="mt-6 border-t border-line pt-5">
      <h2 className="font-medium">Share your flights</h2>
      <p className="mt-2 text-sm leading-relaxed text-faint">Anyone with this code can see your saved flights and follow them live. They can&apos;t add or remove any.</p>
      {code ? (
        <>
          <p className="mt-3 select-all font-mono text-lg tracking-wider">{code}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button onClick={() => copy(`${location.origin}/saved#code=${code}`, "Link")} className={small}>
              Copy link
            </button>
            <button onClick={() => copy(code, "Code")} className={small}>
              Copy code
            </button>
            <button onClick={() => change("DELETE")} disabled={busy} className={small}>
              Stop sharing
            </button>
          </div>
        </>
      ) : (
        <button onClick={() => change("POST")} disabled={busy || code === undefined} className={`${small} mt-3`}>
          Make a view code
        </button>
      )}
      <p role="status" className="mt-2 min-h-5 text-sm text-subtle">
        {note}
      </p>
    </section>
  );
}
