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

## Da fare — checklist migrazione dominio

In ordine; i primi due punti richiedono accesso a DNS e nginxpm (porta 81):

1. [ ] **DNS**: record A `bussola.brusegan.it` → `89.168.19.150`
       (non c'è wildcard su brusegan.it).
2. [ ] **nginx-proxy-manager**: proxy host `bussola.brusegan.it` →
       `webserver_nginx:80` (stessa destinazione di actv-live), certificato
       Let's Encrypt, Force SSL. Mantenere attivo anche
       `actv-live.brusegan.it` verso lo stesso backend.
3. [ ] Attivare il blocco redirect 301 commentato in
       `conf.d/actv-live.conf` e `docker exec webserver_nginx nginx -s reload`.
4. [ ] `.env`: `URL_PATH=https://bussola.brusegan.it` (aggiorna canonical,
       og:url, sitemap.xml). Fino ad allora i canonical restano sul vecchio
       dominio, corretto finché è quello servito.
5. [ ] Google Search Console: funzione "Cambio di indirizzo" + nuova
       proprietà; GA property G-56Z18G0ZJT: rinominare il nome visualizzato.
6. [ ] Umami (se usato): aggiornare nome/dominio del sito tracciato.
7. [ ] GitHub: rinominare repo `actv-live` → `bussola` (opzionale; i vecchi
       URL restano validi via redirect).
8. [ ] Verificare asset grafici: icone PWA e feature graphic recano il
       vecchio nome? Rigenerare se necessario.
9. [ ] Eventuale rinominazione dir `sites/actv-live` → `sites/bussola` +
       `root` nella conf nginx (cosmetico, fare con calma).

## Voci marketing collegate

- [Analisi competitiva MoveVE](competitive-analysis-moveve.md)
- [Pubblicazione Play Store](play-store/README.md) e
  [testi scheda](play-store/listing.md) — già impostati su "Bussolà"
- [Ispirazioni grafiche](ui-inspiration.md)
