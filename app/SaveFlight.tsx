"use client";

import Link from "next/link";
import { useState } from "react";
import { departure, type Flight } from "@/lib/flight";
import { localDay } from "@/lib/saved";
import { api, ApiError } from "./code";

/** Adds the flight on screen to My flights. */
export default function SaveFlight({ flight, saved }: { flight: Flight; saved: boolean }) {
  const [state, setState] = useState<"idle" | "busy" | "saved">(saved ? "saved" : "idle");
  const [error, setError] = useState("");
  const leaves = departure(flight).scheduled ?? departure(flight).latest;
  if (!leaves || !flight.from || flight.phase === "arrived" || flight.phase === "cancelled") return null;
  const save = async () => {
    setState("busy");
    setError("");
    try {
      await api("saved", "POST", { number: flight.ident, date: localDay(leaves, flight.from!.tz), from: flight.from!.code });
      setState("saved");
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return setState("saved");
      setState("idle");
      setError(e instanceof Error ? e.message : "Couldn't save it. Try again.");
    }
  };
  return (
    <div className="mt-6" aria-live="polite">
      {state === "saved" ? (
        <p className="flex h-11 items-center gap-2 text-subtle">
          Saved to
          <Link href="/saved" className="text-prose underline underline-offset-2">
            My flights
          </Link>
        </p>
      ) : (
        <button onClick={save} disabled={state === "busy"} className="h-11 w-full cursor-pointer rounded-lg border border-line bg-surface px-4 font-medium hover:bg-lift disabled:opacity-60">
          {state === "busy" ? "Saving…" : "Save to My flights"}
        </button>
      )}
      {error && <p className="mt-2 text-sm text-bad">{error}</p>}
    </div>
  );
}
