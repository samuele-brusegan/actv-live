# Ispirazioni grafiche per ACTV Live

Osservazioni su MoveVE e altre app di trasporto, con proposte concrete
applicabili alle nostre viste. Raccolte il 4 dicembre 2026.

## Riferimento principale: MoveVE (moveve.it)

### Cosa funziona bene

1. **Ricerca-first in home.** La prima cosa è un campo "Dove vuoi andare?" con
   CTA grande. La nostra home invece chiede subito di scegliere una fermata.
   → Valutare un campo destinazione in testa alla home che apra direttamente
   `/route-finder` con la destinazione precompilata.

2. **Banner avvisi contestuale.** Lo sciopero occupa la prima riga, rosso,
   cliccabile, con dettaglio ("corse garantite fino alle 8:59"). Noi abbiamo
   solo il badge "important-info" discreto.
   → Striscia avviso in cima a home e mappe quando c'è un avviso attivo.

3. **Marker veicoli = badge linea.** Ogni mezzo sulla mappa è una pill con il
   numero di linea colorato (stile ACTV), non un'icona generica: leggibilità
   immediata della rete.
   → In `liveBusMap.js` sostituire le icone con DivIcon "pill" con
   `route_short_name` + colore linea (abbiamo già `/api/line-colors`).

4. **Tile vettoriali.** Mappa nitida a ogni zoom (MapLibre + OpenFreeMap,
   gratuiti) vs nostre tile raster OSM.
   → Valutare migrazione Leaflet → MapLibre GL sulle tre mappe
   (`home`, `linesMap`, `liveBusMap`); Leaflet resta compatibile tramite
   plugin, ma MapLibre è più fluida su mobile.

5. **Contatore veicoli con punto pulsante** ("234 vehicles running" + dot
   verde). Micro-dettaglio che comunica "vivo".
   → Aggiungere lo stesso in `liveBusMap` e nella card mappa della home.

6. **Station boards con banchina.** Le card fermata mostrano "Bay A1" ecc.
   → Se recuperiamo `platform_code`/banchine dal GTFS o dall'endpoint ACTV,
   mostrarle su `stop.php` per Piazzale Roma/Tronchetto/Ferrovia.

7. **Card lista uniformi**: icona a sinistra, titolo + sottotitolo, chevron a
   destra; stessa metrica ovunque (altezza ~74px, radius ~20px).
   → Abbiamo già `home-primary-action`; standardizzare le card di stopList e
   dei preferiti su quella metrica.

8. **Card marea illustrata**: badge numerico + skyline di Venezia + tacca di
   soglia. Costosa, ma è il dettaglio che rende l'app riconoscibile.
   → In futuro, illustrazione proprietaria per la card marea/sciopero.

9. **Splash screen brandizzata** all'avvio della PWA.
   → Aggiungere splash al manifest/startup quando si lavora su Bussolà.

10. **Scorciatoie Casa/Lavoro** ("My trips").
    → Estendere `favoriteRoutes.js`: due slot speciali Home/Work con icona.

## Altri riferimenti

- **Moovit**: step-by-step della corsa con "GO" companion e avviso di discesa;
  le card risultato con barra durata segmentata per gamba del percorso
  (camminata/linea/cambio) sono un'ottima ispirazione per `routeResults`.
- **Citymapper**: lista risultati con confronto tempo/prezzo/pioggia,
  animazioni di transizione mappa→lista, palette linea fedele all'operatore.
- **Transit (app)**: countdown enorme in testa al dettaglio fermata, sfondo
  colorato per linea; il "GO mode" trasforma il telefono in compagno di viaggio.
- **ÖBB Scotty / Trenìt!**: tabellone partenze pulito, ritardo in rosso solo
  quando reale, nessuna grafica superflua — riferimento per `stop.php`.

## Quick wins (basso sforzo, alto effetto)

1. Badge linea colorati al posto delle icone generiche sulla live map.
2. Banner avvisi prominente (sciopero/deviazioni) in home e live-map.
3. Contatore "N mezzi in circolazione" con dot animato.
4. Token di design unificati: radius/ombra/altezza delle card (oggi variano
   tra home, stopList, tripDetails).
5. Numeri tabulari (`font-variant-numeric: tabular-nums`) su orari e
   countdown: evita il "saltellamento" durante i refresh realtime.
6. Campo "Dove vuoi andare?" in home che precompila il route finder.
7. Splash/hero con illustrazione o gradiente più caratteristico (il nostro
   verde pieno è corretto ma anonimo).

## Debiti grafici nostri

- Header verde uguale su quasi tutte le pagine: differenziare la compattezza
  già c'è, ma si può ridurre l'altezza per dare più spazio ai contenuti.
- Il font di sistema va bene, ma i titoli guadagnerebbero da un peso più
  deciso e da letter-spacing negativo (stile MoveVE).
- Bottom nav: aggiungere stato attivo più evidente e badge per avvisi.
