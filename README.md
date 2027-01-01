# Flights

Type a flight number and see its date, departure and arrival times, delays, terminals and gates, with the plane on a live map. A second section, **Past performance**, shows how often a US route arrived on time over a year, for the whole day or the hour your flight leaves, and how often a given layover would have been long enough. Made for **https://flights.jascui.com**.

## Where the data comes from

| What | Source | Cost |
| --- | --- | --- |
| Times, delays, gates, baggage claim | [FlightAware AeroAPI](https://www.flightaware.com/commercial/aeroapi/) | Billed per lookup, with a free monthly allowance. Check their page for current prices. |
| Where the plane is | [adsb.fi](https://adsb.fi), then [adsb.lol](https://adsb.lol) | Free, personal use |
| The path flown | [adsb.lol](https://adsb.lol) recordings (ODbL), then FlightAware | Free, with a daily limit shared by everyone on the same server address; FlightAware's costs about $0.012, once per flight |
| Saved flights, alerts, the view code | [Turso](https://turso.tech) (storage) and GitHub Actions (the timer) | Free |
| Past performance by route | [US Bureau of Transportation Statistics](https://www.transtats.bts.gov/ontime/) | Free, public domain |

Each FlightAware lookup is paid for by the site's owner, so times and gates only show on devices where the access code has been entered. Everyone else sees only the live position.

FlightAware covers recent flights and those up to about two days ahead. Gates appear when the airline posts them, often only a few hours before departure.

## Staying inside the free allowance

FlightAware's Personal plan has $5 of free use a month but no spending cap of its own, so the site has one (`lib/budget.ts`):

- Before every paid lookup it asks FlightAware what the account has used this month, across all its keys. Asking is free.
- At **$4.50** it stops looking up times and gates until next month. The map and live position are free and keep working. The last 50 cents is a cushion, because FlightAware's figure can be 10 minutes behind.
- Recorded paths from FlightAware stop earlier, at $3. The map then draws the direct line.
- If it can't read the figure, it doesn't spend.
- A saved flight costs about 15 cents to follow from the day before until it reaches the gate (about 27 lookups), plus 2 cents if it was saved more than a day and a half ahead.
- The bottom of the page shows what's been used. My flights has the month's figures: used, left, saved flights still to come and when it starts over.

It can only stop this site. Anything else using the same FlightAware account can still spend, though the site counts that too.

A lookup costs about $0.005, and answers are shared and reused: for hours when a flight is a day away, for 30 minutes mid-flight, and for 5 minutes just before departure and after landing.

## Deploying (Vercel)

1. Get an API key from FlightAware AeroAPI (the Personal plan).
2. Import this repo in Vercel as a new project. It detects Next.js by itself.
3. Add two environment variables, then deploy:
   - `FLIGHTAWARE_API_KEY`: the key from step 1.
   - `FLIGHTS_ACCESS_CODE`: a long passphrase of your own. Without it the key is never used.
4. Project → Settings → Domains → add `flights.jascui.com`, then add the DNS record Vercel shows (a `CNAME` for `flights`).

## Saved flights, alerts and sharing

My flights (`/saved`) keeps its list, the phones that get alerts and the view code in a Turso database, in one table called `flights_store`. The site makes the table itself. Add to the Vercel project, then redeploy:

- `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`: from the database's page in Turso.
- `CRON_SECRET`: any long random value. Add the same value to the GitHub repository as an Actions secret with the same name. Without it the list works, but there are no alerts with the site closed.

`.github/workflows/flight-alerts.yml` is the timer: it asks GitHub to call `/api/watch` every five minutes. GitHub runs it when it has room, which in the first day was about every five hours, so it's only a backup. For alerts on time, have a service such as [cron-job.org](https://cron-job.org) (free) send a `POST` to `/api/watch` every five minutes with the header `Authorization: Bearer <CRON_SECRET>`. Most calls spend nothing: `nextCheck` in `lib/saved.ts` decides when FlightAware is asked. `news` in the same file decides what's worth an alert.

One flight number can have several flights a day. Saving one then asks which, and `legsOn` and `onDay` in `lib/saved.ts` keep to that departure airport.

On an iPhone, alerts only work once the site is added to the Home Screen and opened from there.

Two codes: the access code (yours) can do everything. The view code, made on My flights, shows the saved flights and follows them live. It can't change anything, look up other flights in FlightAware or get alerts, and it stops working when you press Stop sharing.

## Updating the past-performance records

They cover nonstop flights within the US on the big US airlines, regional partners included. The government adds a month about two months after it ends. To move the year forward (about 400 MB of downloads, a few minutes), run this with the first and last month, then commit `public/history`:

```bash
node scripts/build-history.mjs 2025-11 2026-10
```

## Local development

```bash
npm install
cp .env.example .env.local
npm run dev
```

`npm test` runs the unit tests.

## How it works

- `app/api/flight`: looks a flight number up, reusing paid answers for as long as they're good.
- `app/api/position`: the live position, cached for a few seconds.
- `app/api/track`: the path flown. The page asks once per flight, then adds the live positions it sees every 15 seconds. Dotted green is where no receiver heard the plane. `lib/track.ts` has the workings.
- `lib/sources.ts`: the only place that talks to the outside services.
- `lib/flight.ts`: phases, delays, which flight to show first, and how often to refresh (`refreshDelay`; never while the page is in the background).
- Over oceans, where no receiver hears the plane, its position is estimated from the schedule. The plane is then drawn as an outline.
- `app/history` is the past-performance page. It reads the files in `public/history`, one per departure airport, so it needs no server or FlightAware lookups. `lib/history.ts` has the sums.
- `app/RouteMap.tsx` draws the globe and `app/mapNames.ts` the names on it, which appear as there is room for them.
- `public/map.json` and `lib/airports.json` are generated by `scripts/build-map.mjs` (Natural Earth) and `scripts/build-airports.mjs` (airportsdata, MIT).
