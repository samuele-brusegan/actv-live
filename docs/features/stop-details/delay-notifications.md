# Avvisi di fermata con Web Push

La campanella sulla fermata o sul percorso preferito registra il dispositivo.
Chi aveva già gli avvisi locali può aprire la campanella della fermata per
attivare Web Push. La dicitura «Avvisi attivi anche con Bussolà chiusa»
compare dopo la conferma del server. Se Web Push non è disponibile, la pagina
aperta continua a controllare i passaggi in locale.

## Attivazione sul server

Servono HTTPS, il database GTFS e PHP CLI con OpenSSL, cURL, mbstring e
pdo_mysql. GMP o BCMath velocizzano la cifratura. Il document root deve
puntare a `public/`. Eseguire i comandi PHP con lo stesso utente del sito.

1. Installare le dipendenze con `composer install --no-dev --optimize-autoloader`.
2. Impostare `PUSH_SUBJECT` in `.env` con un URL HTTPS di contatto oppure un
   indirizzo `mailto:`. Il valore predefinito è `https://bussola.brusegan.it`.
3. Creare `data/web-push/` con permessi 0700 e proprietario uguale all'utente PHP.
   Conservare la directory tra i rilasci. Contiene le chiavi VAPID, le
   sottoscrizioni dei dispositivi, le preferenze e lo stato degli avvisi.
   La sostituzione delle chiavi richiede una nuova sottoscrizione del browser.
4. Eseguire `php scripts/push_tick.php --check` per leggere il feed senza
   inviare avvisi. Eseguire poi `php scripts/push_tick.php` e programmare
   lo stesso comando ogni minuto. Esempio per il crontab dell'utente PHP

   ```cron
   * * * * * cd /var/www/html/actv-live && /usr/bin/php scripts/push_tick.php
   ```

Per lo stack Docker locale, in alternativa a cron, i file in
`scripts/systemd/` usano il container `webserver_php_fpm`. Installarli in
`~/.config/systemd/user/`, eseguire `systemctl --user daemon-reload` e
`systemctl --user enable --now bussola-push.timer`. Il timer richiede
che il gestore systemd dell'utente e il container siano attivi.

## Controlli e limiti

- `GET /api/web-push` restituisce la chiave pubblica se il processo ha
  completato un controllo negli ultimi tre minuti. Una chiave nulla indica
  che il monitoraggio non è pronto. Consultare il log del processo.
- `POST /api/web-push` aggiorna la sottoscrizione, la lingua, le fermate
  e la soglia globale (3, 5, 10 o 15 minuti). La rimozione dell'ultima
  fermata elimina il record. Le risposte 404 e 410 del servizio push
  rimuovono le sottoscrizioni scadute.
- Il processo legge separatamente i feed ACTV di autobus e navigazione.
  Il catalogo degli imbarcaderi identifica il servizio anche per le vecchie
  sottoscrizioni. Se manca un feed, l’altro continua a funzionare e il
  servizio assente non genera avvisi di passaggio.
  Gli avvisi riguardano le corse con previsioni recenti nei prossimi
  30 minuti. Il ritardo è quello dichiarato da ACTV per la fermata.
  Il passaggio è una stima ricavata da due rilevazioni consecutive.
- Per la verifica completa, su un dispositivo con notifiche consentite
  attivare la campanella di una fermata servita, controllare lo stato,
  chiudere tutte le schede e attendere un passaggio. Toccando l'avviso
  si deve aprire la fermata. Il sistema operativo può ritardare la consegna.

## Preferenze dal Profilo

In **Profilo → Avvisi periodici** si cerca la fermata di partenza per nome o codice.
I cataloghi di autobus e vaporetti propongono linea e capolinea, con la fermata
successiva come riferimento. Per i vaporetti si possono scegliere i singoli
approdi e anche le destinazioni aggiuntive osservate nel feed in tempo reale. Si possono selezionare più direzioni per fermata
o tutti i passaggi. La scelta vale anche per Web Push. Le fermate configurate
in precedenza mantengono i filtri testuali finché non vengono modificate.
Salvare una tratta non attiva le notifiche se l’interruttore è spento.

Anticipo (5, 10 o 15 minuti), soglia di ritardo, avvisi di passaggio, giorni e
orari sono comuni alle fermate. I giorni sono quelli di inizio della fascia nel
fuso Europe/Rome. Dalle 22 alle 2 di lunedì include anche martedì fino alle
2. Due orari uguali indicano l’intera giornata.

Il promemoria di discesa è indipendente dai filtri delle fermate. Si sceglie
la destinazione in `/trip-details`. Un nuovo promemoria sostituisce il precedente
e scade dopo quattro ore. Il server usa corsa, progressivo e ID della fermata
nelle previsioni automobilistiche. Se il push non è disponibile, la pagina
aperta usa il progresso GPS del mezzo identificato. L’avviso di vicinanza
richiede la posizione del dispositivo con la mappa della corsa avviata.

Per lo stack locale il timer esegue `scripts/systemd/run-push.sh` dalla
directory indicata nell’unità. Con `--check` verifica il feed senza inviare
messaggi. Quando il DNS interno di PHP non risolve il dominio ACTV, lo script
usa un container temporaneo dalla stessa immagine locale, con il DNS IPv4
del computer. Monta il progetto in lettura e concede scrittura a data/web-push.
