import Link from "next/link";
import type { ReactNode } from "react";

export const field = "h-12 min-w-0 flex-1 rounded-lg border border-line bg-surface px-4 text-base text-prose placeholder:text-faint";
export const action = "h-12 shrink-0 cursor-pointer rounded-lg bg-prose px-5 font-semibold text-canvas hover:bg-white disabled:cursor-default disabled:opacity-60";
export const select = "h-11 min-w-0 cursor-pointer rounded-lg border border-line bg-surface px-3 text-base text-prose";

export const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-prose">
    {children}
  </a>
);

export const Tile = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="rounded-lg border border-line bg-surface px-3 py-2.5">
    <dt>{name}</dt>
    <dd className="mt-0.5 text-base font-semibold text-prose">{children}</dd>
  </div>
);

/** How much of an allowance is gone. Amber from 80%. */
export const Meter = ({ used, limit }: { used: number; limit: number }) => (
  <span aria-hidden="true" className="mt-2 block h-1 overflow-hidden rounded-full bg-line">
    <span className={`block h-full rounded-full ${used > limit * 0.8 ? "bg-late" : "bg-good"}`} style={{ width: `${Math.min(100, (used / limit) * 100)}%` }} />
  </span>
);

/** The map beside (on a phone, above) everything else, with the site's two sections. */
export function Shell({ here, map, children }: { here: "/" | "/saved" | "/history"; map: ReactNode; children: ReactNode }) {
  return (
    <main className="lg:grid lg:h-dvh lg:grid-cols-[26rem_minmax(0,1fr)]">
      <div className={`sticky top-0 lg:relative lg:order-2 lg:h-dvh ${here === "/" ? "h-[42svh]" : "h-[30svh]"}`}>{map}</div>
      <div
        className={`relative z-10 -mt-4 rounded-t-2xl border-t border-line bg-canvas px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3 lg:order-1 lg:mt-0 lg:flex lg:h-dvh lg:min-h-0 lg:flex-col lg:overflow-y-auto lg:rounded-none lg:border-r lg:border-t-0 lg:px-6 ${here === "/" ? "min-h-[calc(58svh+1rem)]" : "min-h-[calc(70svh+1rem)]"}`}
      >
        <nav aria-label="Sections" className="mb-4 flex gap-5 text-sm">
          {(
            [
              ["/", "Live flight"],
              ["/saved", "My flights"],
              ["/history", "Past performance"],
            ] as const
          ).map(([href, name]) => (
            <Link key={href} href={href} aria-current={here === href ? "page" : undefined} className={`flex h-11 items-center border-b-2 ${here === href ? "border-good font-medium text-prose" : "border-transparent text-faint hover:text-prose"}`}>
              {name}
            </Link>
          ))}
        </nav>
        {children}
      </div>
    </main>
  );
}
