# Delay statistics

Historical delay analytics built entirely from data observed **locally** in the
user's browser while they use the app.

- **Route:** `/delay-stats` → `Controller::delayStats()`
- **View:** `app/views/delayStats.php`
- **Client JS:** `public/js/delayHistory.js`

## How data is collected

There is no server-side delay database. While browsing real-time passages (e.g. on
the [stop details](stop-details/realtime-passages.md) page), observed delays are
recorded into `localStorage`:

- Storage key: `delay_history`
- Capped at `MAX_HISTORY_ENTRIES = 500` records (oldest pruned)
- Each record: `{ line, destination, stop, stopName, delay, timestamp }`

## What it shows

`delayHistory.js` aggregates the recorded records and the view renders statistics
such as average/worst delay broken down **by line, by stop, and by time-of-day band**.

## Limitations

- Data is per-device and per-browser (not shared, not synced).
- Statistics are only as complete as the pages the user has visited.

## Raccolta lato server (Delay Intelligence, fase 0)

Oltre allo storico client-side in localStorage, le osservazioni GTFS-RT vengono
campionate anche lato server:

- `scripts/rt_collector_tick.php` (cron ogni 60-90 s): scarica i trip updates
  dei servizi `automobilistico` e `navigation` tramite
  `GtfsRealtime::collectStopObservations()` e inserisce le osservazioni
  per-stop in `rt_observations` (retention 90 giorni).
- `scripts/rt_aggregate_daily.php` (cron giornaliero): aggrega il giorno
  precedente in `delay_daily_stats` (median, p90, mean, samples per
  route+stop+fascia oraria+tipo giorno) per lo storico lungo.
- `GET /api/delay-stats?route_id=<id>[&stop_id=<id>][&days=N]`: mediana, p90,
  media e distribuzione per bande di ritardo sulle osservazioni recenti.
