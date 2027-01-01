const fmt = (tz: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: tz, ...o });

export const time = (iso: string, tz: string) => fmt(tz, { hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export const zoneName = (iso: string, tz: string) =>
  fmt(tz, { timeZoneName: "short" })
    .formatToParts(new Date(iso))
    .find((p) => p.type === "timeZoneName")?.value ?? "";

export const longDate = (iso: string, tz: string) => fmt(tz, { weekday: "long", month: "long", day: "numeric" }).format(new Date(iso));

const dayKey = (at: Date, tz: string) => fmt(tz, { year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
const dayNumber = (at: Date, tz: string) => {
  const [m, d, y] = dayKey(at, tz).split("/").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

/** "Today", "Tomorrow", "Yesterday" or "Fri, Jan 2", as the airport's calendar has it. */
export function shortDate(iso: string, tz: string, now: number): string {
  const diff = dayNumber(new Date(iso), tz) - dayNumber(new Date(now), tz);
  const near: Record<number, string> = { [-1]: "Yesterday", 0: "Today", 1: "Tomorrow" };
  return near[diff] ?? fmt(tz, { weekday: "short", month: "short", day: "numeric" }).format(new Date(iso));
}

/** Calendar days from now until then, by that place's calendar. */
export const daysUntil = (iso: string, tz: string, now: number) => dayNumber(new Date(iso), tz) - dayNumber(new Date(now), tz);

/** How many calendar days later the arrival is, each in its own airport's time. */
export const dayShift = (fromIso: string, fromTz: string, toIso: string, toTz: string) => dayNumber(new Date(toIso), toTz) - dayNumber(new Date(fromIso), fromTz);

/** "2h 14m", "45 min", "3 days". */
export function span(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return `${Math.floor(min / 60)}h ${min % 60}m`;
  return `${Math.round(min / 1440)} days`;
}
