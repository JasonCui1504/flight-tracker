import { PausedError } from "./budget";
import { tellEveryone } from "./alerts";
import { paidAnswer } from "./paid";
import { finished, news, nextCheck, nowTold, onDay, toldOf, type Saved } from "./saved";
import { lock, removeSaved, savedFlights, unlock, updateSaved } from "./store";

const MIN = 60_000;

export const trackerLink = (s: Pick<Saved, "ident" | "date">) => `/?f=${encodeURIComponent(s.ident)}&d=${s.date}`;

/** The saved flights, after checking the ones that are due and sending what's new. */
export async function watch(): Promise<{ flights: Saved[]; paused?: string }> {
  const now = Date.now();
  const list = await savedFlights();
  const gone = list.filter((s) => finished(s, now));
  if (gone.length) await removeSaved(...gone.map((s) => s.id));
  const flights = list.filter((s) => !gone.includes(s)).sort((a, b) => (when(a) < when(b) ? -1 : 1));

  let paused: string | undefined;
  // The timer isn't exact, so a minute early counts as due.
  const due = flights.map((s, i) => ({ s, i })).filter(({ s }) => nextCheck(s, now) - MIN <= now);
  // One at a time, or the timer and an open page would each send the same news.
  if (due.length && (await lock("flights:watching", 55))) {
    try {
      for (const { s, i } of due) {
        try {
          const { at, flights: found } = await paidAnswer(s, 4 * MIN);
          const flight = onDay(found, s.date) ?? s.flight;
          const message = flight && s.told ? news(flight, s.told) : null;
          const told = flight && (s.told ? nowTold(flight, s.told, Boolean(message)) : toldOf(flight));
          flights[i] = { ...s, flight, checked: at, told };
          const still = await updateSaved(flights[i]);
          if (message && still) await tellEveryone({ ...message, url: trackerLink(s), tag: s.id });
        } catch (e) {
          if (e instanceof PausedError) {
            paused = e.message;
            break;
          }
          console.error(`watching ${s.id}:`, e); // Tried again next time.
        }
      }
    } finally {
      await unlock("flights:watching");
    }
  }
  return { flights, paused };
}

const when = (s: Saved) => s.flight?.out.scheduled ?? s.flight?.off.scheduled ?? `${s.date}T12:00:00Z`;
