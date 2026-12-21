# Navigazione e Profilo di Bussolà

## Flussi disponibili

| Tab | Azione principale | Passo successivo |
| --- | --- | --- |
| Home | Riprendere il viaggio o consultare le fermate vicine e preferite | Aprire i passaggi o ricalcolare la partenza |
| Fermate | Cercare per nome o zona | Consultare i passaggi, seguire una fermata e aprire la corsa |
| Percorsi | Impostare partenza, destinazione e orario | Confrontare le soluzioni e aprire le singole tratte |
| Mappa | Individuare i mezzi in servizio | Aprire la corsa, le linee o gli orari |
| Profilo | Gestire preferiti, avvisi, modalità di viaggio, lingua e tema | Aprire gli elementi salvati, le statistiche e le impostazioni dei dati |

Il profilo è locale al dispositivo. La lingua usa il cookie già previsto dal sito.
Le preferenze di ricerca e del servizio sulla mappa sono condivise con le pagine
operative. Cambiandole lì, il Profilo mostra l’ultima scelta al successivo caricamento.

## Pagine e collegamenti

- Fermate e il selettore di Percorsi condividono ricerca, preferite, recenti, zone e ordinamento per distanza. La zona corrisponde alla prima parola del nome della fermata. La posizione viene richiesta solo al tocco su **Vicine**. Gli indirizzi sono disponibili in Percorsi.
- In Mappa, **Mezzi** e **Linee** condividono centro, zoom, servizio e linea. I collegamenti a `/lines-map` aprono `/live-map?view=lines`.
- **Orari** apre i dettagli della corsa da ogni passaggio. Per i vaporetti la sequenza delle fermate usa gli orari programmati. **Cerca una corsa** mantiene la ricerca automobilistica per linea, giorno, partenza, destinazione e ora. I collegamenti a `/trip-finder` aprono `/line-schedule?view=trips`.
- `/home-alt` rimanda alla Home. `/routes` e `/route` rimandano a `/admin/routes`, accessibile con autenticazione. I reindirizzamenti mantengono i parametri. Widget e amministrazione restano senza la barra delle tab.

## Viaggio in corso

**Avvia viaggio** salva sul dispositivo una copia del percorso, anche per il ritorno. È attivo un viaggio alla volta. La Home permette di riaprirlo e terminarlo. Una nuova ricerca lascia il viaggio attivo finché non se ne avvia un altro.

Con la Home visibile il controllo avviene ogni 30 secondi. Il server considera gli aggiornamenti GTFS-RT osservati negli ultimi tre minuti. In assenza di stime viene mostrato l’orario programmato. Il calcolo usa l’ora di Venezia e include i tratti a piedi. Con un margine di due minuti o meno o una cancellazione, la Home propone un nuovo percorso verso la destinazione salvata. La fermata di partenza è stimata dagli orari della corsa. Se mancano le fermate intermedie viene proposta la fermata di discesa. Il ricalcolo riguarda la sola andata.
