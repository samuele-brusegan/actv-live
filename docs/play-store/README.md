# Pubblicazione Play Store — Bussolà (Android)

Piano operativo per portare l'app Android **Bussolà** sul Google Play Store.

> ⚠️ Passaggio critico: gli **account sviluppatore personali creati dopo il
> 13/11/2023 devono completare un test chiuso con almeno 12 tester opt-in
> per 14 giorni continui** prima di poter chiedere l'accesso alla produzione.
> La pagina [`/beta`](../../app/views/betaTester.php) sul sito raccoglie le
> email dei tester: è già live ed è il primo passo del percorso.

## Checklist

### 1. Account e prerequisiti

- [ ] Account Google Play Developer (25 $ una tantum, verifica identità)
- [ ] Package name definitivo, es. `it.brusegan.bussola` (non cambiabile dopo)
- [ ] Keystore di firma generato e archiviato in sicurezza
      (`keytool -genkey -v -keystore bussola.keystore -alias bussola -keyalg RSA -keysize 4096 -validity 10000`)
- [ ] App compilata come **AAB** (`./gradlew bundleRelease`)

### 2. Asset grafici obbligatori

- [ ] Icona app 512×512 PNG (32-bit, no alpha piena)
- [ ] Feature graphic 1024×500
- [ ] Minimo 2 screenshot telefono (consigliati 4–8, 16:9 o 9:16)
      → materiale di partenza in [`../spec/screenshots/`](../spec/screenshots/)
- [ ] Eventuale screenshot tablet 7"/10"

### 3. Scheda store

Testi pronti in [listing.md](listing.md) (IT + EN):

- Titolo (max 30 caratteri)
- Descrizione breve (max 80)
- Descrizione completa (max 4000)
- Categoria: **Mappe e navigatori** / Viaggi
- Tag consigliati

### 4. Conformità

- [ ] Privacy policy URL → `https://actv-live.brusegan.it/privacy` (già copre l'app)
- [ ] Modulo "Sicurezza dei dati" — in base alla privacy attuale:
      posizione usata solo localmente, niente dati condivisi con terze parti,
      niente analytics nell'app → quasi tutto "Non raccolti"
- [ ] Classificazione contenuti (questionario IARC → PEGI 3)
- [ ] Pubblico di destinazione: tutti
- [ ] Dichiarazione app "notizie/governo": no

### 5. Test chiuso (obbligatorio per account personali)

- [ ] Creare track "Test chiuso" → caricare AAB + note di rilascio
- [ ] Creare elenco tester: incollare le email raccolte su
      `https://actv-live.brusegan.it/beta` (esportabili da
      `/admin/beta-testers`, anche CSV)
- [ ] Obiettivo: **≥ 12 tester attivi per 14 giorni consecutivi**
- [ ] Una volta creato il track, Google fornisce il link opt-in
      `https://play.google.com/apps/testing/<package>` → impostarlo in
      `.env` come `PLAY_TESTER_URL` (la pagina /beta lo mostra
      automaticamente) e condividerlo nella pagina beta
- [ ] Dopo 14 giorni: "Richiedi accesso alla produzione" dal Dashboard

### 6. Produzione

- [ ] Completare scheda store, classificazione, prezzo (gratis), paesi
- [ ] Promuovere la release dal test chiuso a produzione
- [ ] Impostare `PLAY_STORE_URL` in `.env` → la pagina /beta diventa la
      landing "scarica l'app"
- [ ] `assetlinks.json` se l'app apre link del sito (App Links / TWA)

## Variabili `.env` collegate

```ini
PLAY_TESTER_URL=    # link opt-in closed track (compare su /beta)
PLAY_STORE_URL=     # pagina store pubblica (compare su /beta)
```

## Idee per la visibilità al lancio

- La pagina `/beta` è indicizzabile e in sitemap: può posizionarsi per
  ricerche tipo "app ACTV Venezia Android".
- Al lancio in produzione, valutare post sul canale feedback + widget nei
  siti amici (lo shareable-widget esiste già).
- Screenshot della scheda store con la mappa live (la feature più visiva).
