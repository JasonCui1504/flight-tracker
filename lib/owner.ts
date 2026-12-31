import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { access, noStore } from "./access";
import { hasStore, redis } from "./store";

// Two kinds of code. The access code (FLIGHTS_ACCESS_CODE) is the owner's. The
// view code is one the owner makes on My flights to give away: it shows their
// saved flights and follows them live, and nothing else.

const VIEW = "flights:view-code";
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // without 0/O and 1/I/L

export const viewCode = () => redis<string | null>("GET", VIEW);
export const stopSharing = () => redis("DEL", VIEW);
export async function newViewCode(): Promise<string> {
  const code = Array.from({ length: 12 }, (_, i) => (i && i % 4 === 0 ? "-" : "") + LETTERS[randomInt(LETTERS.length)]).join("");
  await redis("SET", VIEW, code);
  return code;
}

const digest = (s: string) => createHash("sha256").update(s.toUpperCase().replace(/[^A-Z0-9]/g, "")).digest();

export type Role = "owner" | "viewer" | null;

/** Who a request's code belongs to. Throws if that can't be checked just now, which isn't the same as a wrong code. */
export async function role(request: Request): Promise<Role> {
  const { paid, unlocked } = access(request);
  if (unlocked) return "owner";
  const given = request.headers.get("x-flights-code");
  if (!paid || !given || !hasStore()) return null;
  const right = await viewCode();
  return right && timingSafeEqual(digest(given), digest(right)) ? "viewer" : null;
}

const no = (error: string, status: number) => Response.json({ error }, { status, ...noStore });

const guarded = (viewers: boolean, handle: (request: Request, who: "owner" | "viewer") => Promise<Response>) => async (request: Request) => {
  try {
    const { paid, given } = access(request);
    if (!paid) return no("Saved flights need FlightAware and an access code to be set up on this site.", 503);
    const who = await role(request);
    if (!who) return no(given ? "That code isn't right." : "Locked", 401);
    if (who === "viewer" && !viewers) return no("Your code is for viewing only.", 403);
    if (!hasStore()) return no("Saving isn't set up yet. In Vercel, open this project's Storage tab and connect Upstash for Redis, then redeploy.", 503);
    return await handle(request, who);
  } catch (e) {
    console.error(new URL(request.url).pathname, e);
    return no("Something went wrong on the site. Try again in a minute.", 502);
  }
};

/** For the site's owner only. */
export const forOwner = (handle: (request: Request) => Promise<Response>) => guarded(false, handle);
/** For the owner, and anyone with the view code. */
export const forViewers = (handle: (request: Request, who: "owner" | "viewer") => Promise<Response>) => guarded(true, handle);
