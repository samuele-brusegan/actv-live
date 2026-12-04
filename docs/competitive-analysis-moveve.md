# Analisi competitiva: MoveVE

Analisi di **MoveVE** ([moveve.it](https://moveve.it)), PWA per il trasporto
pubblico a Venezia lanciata a inizio dicembre 2026 (sviluppata da Marco
Monetti), e confronto con ACTV Live. Aggiornata al 4 dicembre 2026.

## Cosa offre MoveVE

| Area | Funzionalità osservate |
| --- | --- |
| Copertura | Bus, vaporetti, tram, People Mover **e treni** (Trenitalia/RFI da stazioni vicine) |
| Realtime | Posizioni live su mappa (MapLibre + OpenFreeMap, tile vettoriali), "N veicoli in circolazione" |
| Avvisi | Banner sciopero in home e in mappa, corse garantite durante sciopero, avvisi da canale Telegram AVM/Actv, treni cancellati |
| Marea | Livello attuale + prossimo picco, soglia 85 cm, **linee modificate dalla marea applicate al planner** |
| Meteo | Card meteo (Open-Meteo) |
| Planner | Percorsi con cambi, biglietto consigliato con prezzo |
| Fermate | "Station boards" con numero di banchina/pontile (es. "Bay A1" a Piazzale Roma) |
| Personale | "My trips": scorciatoie Casa/Lavoro |
| Lingue | 4 (IT, EN, ES, FR) |
| Distribuzione | Solo PWA (nessuna app nativa), push notification opt-in per scioperi/acqua alta |
| SEO | URL parlanti (`/it/fermate/piazzale-roma`), pagine guida statiche per le tratte più cercate (`/guida/aeroporto-venezia`), pagina `/marea`, `/alerts` |
| Modello | Gratis, niente registrazione, niente pubblicità |

## Punti di forza di ACTV Live (dove siamo già avanti)

- **App Android nativa "Bussolà"** (MoveVE è solo PWA): notifiche locali,
  fermate monitorate, integrazione col sistema.
- Storico ritardi osservato dall'utente (delay-stats), anche se oggi è solo
  lato client.
- Widget incorporabile in siti esterni.
- Trip Finder e Trip Details con il veicolo seguito sulla mappa e mezzi vicini.
- Strumenti admin già pronti (GTFS-RT inspector, pipeline, feedback, log).
- Open source (MIT): chiunque può verificare e contribuire.

## Gap rispetto a MoveVE

| Priorità | Gap | Impatto |
| --- | --- | --- |
| Alta | Nessun sistema di avvisi strutturato (scioperi, deviazioni, marea) | La home di MoveVE risponde alla domanda "il mio bus passa oggi?" — la nostra no |
| Alta | Marea non coperta | Feature distintiva e molto "veneziana"; MoveVE la applica perfino al routing |
| Alta | Treni assenti | Copre il caso Mestre↔Venezia e aeroporto, molto frequente |
| Media | SEO: pagine statiche e URL parlanti | ✅ Corretto in parte oggi con `/fermata/{slug}`; restano le pagine guida |
| Media | Numero banchina/pontile | Molto utile a Piazzale Roma/Tronchetto |
| Media | Info biglietti/prezzi | Domanda tipica dei turisti |
| Media | Scorciatoie Casa/Lavoro | Retention quotidiana |
| Bassa | 4 lingue vs 2 | ES/FR utili per turisti |

## Kill feature proposta: **"Delay Intelligence"**

> Orari di arrivo **predetti** con livello di affidabilità, e avvisi proattivi
> quando le tue linee abituali accumulano ritardo.

Perché questa:

- **Nessun concorrente la fa.** MoveVE mostra i ritardi medi tipici della
  linea; noi possiamo dare una previsione puntuale ("arriva alle 8:12, non
  8:10 — affidabilità alta") perché osserviamo il servizio reale minuto per
  minuto.
- **Capitalizza un asset già esistente**: infrastruttura GTFS-RT, pipeline
  dati e l'app Bussolà con fermate monitorate e notifiche locali.
- Si integra naturalmente nell'app nativa: push "la linea 7E del tuo tragitto
  delle 8:15 sta accumulando +9 min" è qualcosa che una PWA difficilmente
  offre in modo affidabile.
- Effetto rete: lo storico server-side produce statistiche pubbliche di
  puntualità per linea/fermata (report "linea più puntuale"), contenuto
  indicizzabile e condivisibile — vantaggio SEO secondario.

### Piano di implementazione

**Fase 0 — Raccolta storico lato server**

- Nuovo script `scripts/rt_collector_tick.php` richiamato da cron ogni 60–90 s
  (pattern già usato da `scripts/gtfs_update_tick.php`).
- Legge `GtfsRealtime::read('updates', servizio)` e `read('vehicles', …)` per
  `automobilistico` e `navigation`.
- Persiste in tabella `rt_observations`
  `(id, service, trip_id, route_id, stop_id, stop_sequence, scheduled_ts,
  observed_delay_s, observed_ts, collected_at)` con indice su
  `(route_id, stop_id, observed_ts)`.
- Retention: righe dettagliate 90 giorni; un job notturno aggrega in
  `delay_daily_stats (route_id, stop_id, day_type, hour_band, median_delay_s,
  p90_delay_s, samples)` per lo storico lungo.

**Fase 1 — Servizio di previsione**

- `app/services/ArrivalPredictor.php`: per una corsa/fermata fonde
  1) orario schedulato GTFS, 2) delay GTFS-RT corrente, 3) statistica storica
  (mediana ritardo per route+stop+fascia oraria+tipo giorno) come prior quando
  il realtime manca o è incoerente.
- Output: `predicted_ts`, `delay_s`, `confidence` (0–1) + `source`
  (`realtime|history|schedule`).
- Endpoint: estendere `/api/stop-upcoming` e `/api/navigation/passages` con i
  nuovi campi (retrocompatibile).

**Fase 2 — UI**

- Badge previsione su `stop.php` e tabellone: "8:12 (±2′)" + indicatore
  affidabilità (puntini o colore) + freccia trend se il ritardo sta crescendo.
- In `tripDetails` la timeline della corsa usa i tempi predetti dove
  disponibili.
- i18n IT/EN per le nuove stringhe.

**Fase 3 — Avvisi proattivi (app Bussolà + sito)**

- API `/api/stop-alert?stop_id=&route_id=` che restituisce "in anomalia" quando
  la mediana mobile del ritardo supera una soglia.
- L'app (fermate monitorate già esistenti) interroga periodicamente e genera
  notifica locale; sul sito, le fermate preferite mostrano lo stato.

**Fase 4 — Statistiche pubbliche di puntualità**

- `/delay-stats` passa da localStorage personale a dati server aggregati:
  classifica linee più/meno puntuali, heatmap per fascia oraria — pagina
  indicizzabile e citabile.

**Fuori scope (fast-follow documentato)**

- Avvisi sciopero/marea strutturati applicati al planner (v. gap alta
  priorità): va progettato insieme, ma è un workstream separato.
- Treni Trenitalia/RFI: richiede feed GTFS o API ViaggiaTreno — stimare a
  parte.

### Metriche di successo

- % previsioni con errore ≤ 3 min sulle fermate ad alto traffico;
- utenti con ≥1 fermata monitorata;
- apertura notifiche delay;
- crescita traffico organico su `/delay-stats` e `/fermata/*`.
