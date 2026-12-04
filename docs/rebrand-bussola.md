# Rebrand: ACTV Live → Bussolà

Decisione del 4 dicembre 2026: il progetto adotta **Bussolà** come nome
unico per sito web e app Android (il nome dell'app era già Bussolà).
Motivazioni: "ACTV" è un marchio di ACTV S.p.A. (il vecchio nome era
dichiarato "provvisorio" nella pagina crediti) e la concorrente MoveVE usa
un brand proprio.

**Nuovo dominio scelto: `bussola.brusegan.it`** (sottodominio del dominio
esistente; un dominio dedicato si può aggiungere in seguito con la stessa
procedura).

## Già fatto (codice)

- Tutte le stringhe utente "ACTV Live" → "Bussolà": `lang/it.php`,
  `lang/en.php`, viste, `public/commons/head.php` (`og:site_name`,
  `apple-mobile-web-app-title`), JSON-LD in home, titoli pagine admin.
- `public/pwa/site.webmanifest`: `name`/`short_name` = "Bussolà".
- `public/sw.js`: titoli notifiche push e pagina offline; cache rinominati
  `bussola-{static,data,api}-v3.0-bussola` (la pulizia elimina anche i
  vecchi cache `actv-*`).
- `package.json`/`package-lock.json`: name `bussola`; `composer.json`:
  `samuele-brusegan/bussola` + namespace `SamueleBrusegan\Bussola\`.
- User-Agent esterno (`RoadSnapper`) → `Bussola/1.0`; marker cron
  `# BEGIN/END BUSSOLA GTFS UPDATE`.
- Disclaimer crediti aggiornato: il nome non è più "provvisorio".
- Conf nginx `containers-vps/docker/webserver/nginx/conf.d/actv-live.conf`:
  `server_name` accetta già `bussola.brusegan.it` (blocco redirect 301 dal
  vecchio dominio pronto ma commentato).

## Tenuto deliberatamente (non rinominare)

- Chiavi storage browser: `actv-live-map-*`, `actvLive.tripFinder`,
  `cookie_consent_accepted` — rinominarle farebbe perdere lo stato utente.
- Globali JS/env: `window.ACTV_LANG`, `ACTV_PERF_DIAGNOSTICS`, tag
  `actv-notification` — invisibili all'utente.
- `DB_NAME=actv` e tabella `actv_live_test` — naming infra.
- Directory sul server `/var/www/html/actv-live` (= `sites/actv-live`) e
  repo GitHub `samuele-brusegan/actv-live` — rinominabili in seguito;
  i link GitHub nel sito continuano a funzionare (redirect automatico).
- La parola "ACTV" quando indica l'operatore o i dati (SEO: gli utenti
  cercano "orari ACTV").

## Migrazione dominio — stato

**Fatto il 4 dicembre 2026:**

1. [x] **DNS**: `bussola CNAME vps.brusegan.it` creato nel pannello Tophost
       (cp.tophost.it → Gestione DNS), attivo sul nameserver autoritativo.
2. [x] **nginx-proxy-manager**: proxy host `bussola.brusegan.it` →
       `webserver_nginx:80` con certificato Let's Encrypt (creato via API,
       proxy_host id 36, cert id 47), SSL forzato.
3. [x] **Redirect**: `conf.d/actv-live.conf` accetta entrambi i nomi e fa
       301 dal vecchio dominio per le pagine; **`/api/*` resta servita
       senza redirect** perché le app Bussolà già installate chiamano
       `actv-live.brusegan.it` (un 301 convertirebbe i POST in GET).
4. [x] `.env`: `URL_PATH=https://bussola.brusegan.it` → canonical, og:url
       e sitemap puntano al nuovo dominio.
5. [x] App Flutter `bussola`: `defaultBaseUrl` aggiornato al nuovo dominio
       (efficace dalla prossima release; quelle installate continuano a
       usare l'API sul vecchio dominio).

**Ancora da fare:**

- [ ] Google Search Console: funzione "Cambio di indirizzo" + nuova
      proprietà; GA property G-56Z18G0ZJT: rinominare il nome visualizzato.
- [ ] Umami (se usato): aggiornare nome/dominio del sito tracciato.
- [ ] GitHub: rinominare repo `actv-live` → `bussola` (opzionale; i vecchi
      URL restano validi via redirect).
- [ ] Verificare asset grafici: icone PWA e feature graphic recano il
      vecchio nome? Rigenerare se necessario.
- [ ] Eventuale rinominazione dir `sites/actv-live` → `sites/bussola` +
      `root` nella conf nginx (cosmetico, fare con calma).

## Voci marketing collegate

- [Analisi competitiva MoveVE](competitive-analysis-moveve.md)
- [Pubblicazione Play Store](play-store/README.md) e
  [testi scheda](play-store/listing.md) — già impostati su "Bussolà"
- [Ispirazioni grafiche](ui-inspiration.md)
