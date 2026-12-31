import { createHash, timingSafeEqual } from "node:crypto";

const digest = (s: string) => createHash("sha256").update(s).digest();

export const noStore = { headers: { "Cache-Control": "no-store" } };

/** Whether FlightAware is set up, whether a code came with the request, and whether it's the right one. */
export function access(request: Request): { paid: boolean; given: boolean; unlocked: boolean } {
  const secret = process.env.FLIGHTS_ACCESS_CODE;
  const paid = Boolean(process.env.FLIGHTAWARE_API_KEY && secret);
  const code = request.headers.get("x-flights-code");
  return { paid, given: code !== null, unlocked: paid && code !== null && timingSafeEqual(digest(code), digest(secret!)) };
}
