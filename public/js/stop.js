/**
 * Gestione della visualizzazione dei passaggi per una specifica fermata.
 */

// Estrazione parametri dall'URL; su /fermata/{slug} arrivano da window.ACTV_STOP_*
const urlParams = new URLSearchParams(window.location.search);
const stationId = urlParams.get('id') || window.ACTV_STOP_ID || null;
const rawStationName = urlParams.get('name') || window.ACTV_STOP_NAME || null;
const stationName = rawStationName ? decodeURIComponent(rawStationName) : null;

/**
 * Gestione dei Preferiti
 */

/** @returns {Array} Lista delle fermate preferite dal localStorage */
function getFavorites() {
    try {
        const favorites = localStorage.getItem('favorite_stops');
        return favorites ? JSON.parse(favorites) : [];
    } catch (e) {
        console.error("Errore nel parsing dei preferiti:", e);
        return [];
    }
}

/** @returns {boolean} True se la fermata corrente è tra i preferiti */
function isFavorite() {
    const favorites = getFavorites();
    if (!stationId) return false;

    // Supporta ID singoli (es. "4825") o multipli (es. "4825-4826")
    const currentIds = stationId.split('-');

    return favorites.some(fav => {
        if (fav.ids && Array.isArray(fav.ids)) {
            return fav.ids.some(id => currentIds.includes(id));
        }
        return fav.id === stationId || currentIds.includes(fav.id);
    });
}

/** Alterna lo stato di preferito per la fermata corrente */
function toggleFavorite() {
    let favorites = getFavorites();
    const favoriteBtn = document.getElementById('favorite-btn');

    if (isFavorite()) {
        const currentIds = stationId.split('-');
        favorites = favorites.filter(fav => {
            if (fav.ids && Array.isArray(fav.ids)) {
                return !fav.ids.some(id => currentIds.includes(id));
            }
            return fav.id !== stationId && !currentIds.includes(fav.id);
        });
    } else {
        favorites.push({
            id: stationId.split('-')[0],
            ids: stationId.split('-'),
            name: stationName || `${actvT('js.stop.stop','Fermata')} ${stationId}`
        });
    }

    localStorage.setItem('favorite_stops', JSON.stringify(favorites));
    updateFavoriteButton();
}

/** Aggiorna l'aspetto visivo del pulsante preferiti */
function updateFavoriteButton() {
    const favoriteBtn = document.getElementById('favorite-btn');
    if (!favoriteBtn) return;

    const favorited = isFavorite();
    favoriteBtn.classList.toggle('favorited', favorited);
    favoriteBtn.title = favorited ? actvT('js.stop.unfav','Rimuovi dai preferiti') : actvT('js.stop.fav','Aggiungi ai preferiti');
}

/**
 * Recupero Dati API
 */

/** Recupera i passaggi in tempo reale dal backend ACTV.
 *  Ritorna un array (anche vuoto) oppure null in caso di errore di rete. */
async function fetchRealtimePassages() {
    if (!stationId) return [];

    try {
        const ctrl = new AbortController();
        const timeoutId = setTimeout(() => ctrl.abort(), 2500);
        const response = await fetch(`https://oraritemporeale.actv.it/aut/backend/passages/${stationId}-web-aut`, {
            cache: 'no-cache',
            signal: ctrl.signal
        });

        clearTimeout(timeoutId);

        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const data = await response.json();
        if (!Array.isArray(data)) return [];
        // ACTV a volte lascia destination vuota: l'ultimo timing point è il
        // capolinea della corsa (= headsign GTFS), quindi ricavarla da lì
        // migliora anche il match dedup con i passaggi previsti.
        data.forEach(p => {
            if (!p.destination && Array.isArray(p.timingPoints) && p.timingPoints.length) {
                p.destination = p.timingPoints[p.timingPoints.length - 1].stop || p.destination;
            }
        });
        return data;
    } catch (error) {
        console.warn("Errore fetch passaggi real-time:", error);
        return null;
    }
}

/** Recupera i passaggi PREVISTI (orari GTFS dal DB). Ritorna sempre un array. */
async function fetchScheduledPassages() {
    if (!stationId) return [];

    try {
        const response = await fetch(`/api/gtfs-passages?stop=${encodeURIComponent(stationId)}&return=true`, {
            cache: 'no-cache',
        });
        if (!response.ok) return [];
        const data = await response.json();
        // Tengo solo quelli nella prossima ora
        const now = new Date();
        const nextHour = new Date(now.getTime() + 60 * 60 * 1000 * 2);
        const nextHourStr = nextHour.toISOString().slice(11, 16);
        return Array.isArray(data) ? data.filter(p => p.time < nextHourStr) : [];
    } catch (error) {
        console.warn("Errore fetch passaggi previsti:", error);
        return [];
    }
}

/** Orari Navigazione dalla cache GTFS locale (separati dai passaggi bus). */
async function fetchNavigationPassages() {
    if (!stationId) return [];
    const ids = stationId.split('-').filter(Boolean);
    const time = new Date().toTimeString().slice(0, 8);
    try {
        const responses = await Promise.all(ids.map(async id => ({
            id,
            data: await fetch(`/api/navigation/passages?stop_id=${encodeURIComponent(id)}&time=${encodeURIComponent(time)}`, { cache: 'no-store' })
                .then(r => r.ok ? r.json() : [])
        })));
        const result = [];
        responses.forEach(({ id, data }) => (Array.isArray(data) ? data : []).forEach(line => (line.departures || []).forEach(departure => result.push({
            line: line.route_short_name || line.route_id || '?',
            trip_id: departure.trip_id,
            gtfs_stop_id: id,
            destination: departure.destination || 'Navigazione',
            time: departure.time,
            real: false,
            service: 'navigation',
            route_color: line.route_color,
            route_text_color: line.route_text_color,
            stop_lat: line.stop_lat,
            stop_lon: line.stop_lon,
            stop: stationName || stationId
        }))));
        return result;
    } catch (error) {
        console.warn('Errore passaggi Navigazione:', error);
        return [];
    }
}

function createNavigationPassageCard(p) {
    const card = document.createElement('div');
    card.className = 'passage-card navigation-passage';
    if (p.gtfs_stop_id != null) card.dataset.stopId = String(p.gtfs_stop_id);
    const color = /^#?[0-9a-f]{6}$/i.test(String(p.route_color || '')) ? 'background-color:#' + String(p.route_color).replace('#', '') + ';' : '';
    const textColor = /^#?[0-9a-f]{6}$/i.test(String(p.route_text_color || '')) ? 'color:#' + String(p.route_text_color).replace('#', '') + ';' : '';
    card.innerHTML = '<div class="d-flex align-items-center"><div class="line-badge" style="' + color + textColor + '">⛴ ' + p.line + '</div><div class="passage-info"><span class="passage-dest"><b>' + p.destination + '</b></span><br><span class="passage-meta">Navigazione</span>' + vehicleInfoHtml(p) + '</div></div><div class="passage-time-column"><span class="time-badge scheduled">' + p.time + '</span></div>';
    return card;
}

function passageDistanceMeters(vehicle, passage) {
    const values = [vehicle?.vehicle_position?.lat, vehicle?.vehicle_position?.lon, passage?.stop_lat, passage?.stop_lon].map(Number);
    if (!values.every(Number.isFinite)) return null;
    const [lat1, lon1, lat2, lon2] = values.map(value => value * Math.PI / 180);
    const h = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function passageVehicleLabel(meters) {
    if (!Number.isFinite(meters)) return actvT('js.stop.posOk','Posizione rilevata');
    if (meters < 950) return `a ${Math.max(10, Math.round(meters / 10) * 10)} m`;
    return `a ${(meters / 1000).toFixed(1).replace('.', ',')} km`;
}

/** Distanza in linea d'aria del mezzo dalla sotto-fermata piu' vicina della
 *  pagina: fallback quando il passaggio non ha coordinate proprie. */
function stationDistanceMeters(vehicle, coords = pageStopCoords) {
    let best = null;
    (coords || []).forEach(point => {
        const d = passageDistanceMeters(vehicle, { stop_lat: point.lat, stop_lon: point.lon });
        if (d != null && (best === null || d < best)) best = d;
    });
    return best;
}

function vehicleInfoHtml(p) {
    if (!p.vehicle_info) return '';
    const progress = p.vehicle_progress;
    const detail = progress?.boardingPassed
        ? actvT('js.stop.passed','Il mezzo ha già superato questa fermata')
        : `${passageVehicleLabel(p.vehicle_distance_m)}${progress?.stopsToBoarding > 0 ? ` · ${progress.stopsToBoarding} ${progress.stopsToBoarding === 1 ? actvT('js.stop.stop1','fermata') : actvT('js.stop.stopN','fermate')}` : ''}`;
    return `<span class="passage-vehicle-info"><span class="passage-vehicle-dot"></span>${detail}</span>`;
}

/** Coordinate delle sotto-fermate della pagina: servono da fallback per i
 *  passaggi real-time privi di stop_lat/stop_lon (distanza mezzo-fermata). */
let pageStopCoords = [];
let pageStopCoordsPromise = null;
function fetchPageStopCoords() {
    if (!pageStopCoordsPromise) {
        pageStopCoordsPromise = fetch(`/api/stops?stop=${encodeURIComponent(stationId)}`, { cache: 'no-cache' })
            .then(r => r.ok ? r.json() : [])
            .then(stops => (Array.isArray(stops) ? stops : [])
                .map(s => ({ lat: Number(s.stop_lat ?? s.lat), lon: Number(s.stop_lon ?? s.lng ?? s.lon) }))
                .filter(c => Number.isFinite(c.lat) && Number.isFinite(c.lon)))
            .catch(() => { pageStopCoordsPromise = null; return []; });
    }
    return pageStopCoordsPromise;
}

async function fetchStopVehicles(tripIds = []) {
    const ids = [...new Set(tripIds.filter(Boolean).map(String))].join(',');
    if (!ids) return [];
    const urls = [
        `/api/realtime/vehicles?service=automobilistico&tripIds=${encodeURIComponent(ids)}`,
        `/api/navigation/vehicles?tripIds=${encodeURIComponent(ids)}`
    ];
    const responses = await Promise.allSettled(urls.map(async url => {
        const response = await fetch(url, { cache: 'no-store' });
        if (!response.ok) return [];
        const payload = await response.json();
        return Array.isArray(payload) ? payload : (Array.isArray(payload?.vehicles) ? payload.vehicles : []);
    }));
    return responses.flatMap(result => result.status === 'fulfilled' ? result.value : []);
}

function attachVehiclesToPassages(passages, vehicles) {
    const byTrip = new Map((vehicles || []).filter(vehicle => vehicle.trip_id && vehicle.vehicle_position)
        .map(vehicle => [String(vehicle.trip_id), vehicle]));
    (passages || []).forEach(passage => {
        const vehicle = byTrip.get(String(passage.trip_id || ''));
        if (!vehicle) return;
        passage.vehicle_info = vehicle.vehicle_position;
        passage.vehicle_distance_m = passageDistanceMeters(vehicle, passage) ?? stationDistanceMeters(vehicle);
    });
    return passages;
}

function passageVehicleProgress(passage, shape) {
    const stops = Array.isArray(shape?.stops) ? shape.stops : [];
    const boardingIndex = stops.findIndex(stop => String(stop.id ?? stop.stop_id) === String(passage.gtfs_stop_id));
    if (!passage.vehicle_info || boardingIndex < 0) return null;
    let nearestIndex = -1;
    let nearestDistance = Infinity;
    stops.forEach((stop, index) => {
        const distance = passageDistanceMeters({ vehicle_position: passage.vehicle_info }, {
            stop_lat: stop.lat ?? stop.stop_lat,
            stop_lon: stop.lng ?? stop.lon ?? stop.stop_lon
        });
        if (distance != null && distance < nearestDistance) { nearestDistance = distance; nearestIndex = index; }
    });
    if (nearestIndex < 0) return null;
    const boardingDistance = passageDistanceMeters({ vehicle_position: passage.vehicle_info }, {
        stop_lat: stops[boardingIndex].lat ?? stops[boardingIndex].stop_lat,
        stop_lon: stops[boardingIndex].lng ?? stops[boardingIndex].lon ?? stops[boardingIndex].stop_lon
    });
    return {
        stopsToBoarding: boardingIndex - nearestIndex,
        boardingPassed: nearestIndex > boardingIndex && boardingDistance > 150
    };
}

async function enrichPassageProgress(passages) {
    const groups = new Map();
    (passages || []).filter(p => p.vehicle_info && p.trip_id).forEach(p => {
        const service = p.service === 'navigation' ? 'navigation' : 'automobilistico';
        if (!groups.has(service)) groups.set(service, new Set());
        groups.get(service).add(String(p.trip_id));
    });
    const responses = await Promise.allSettled([...groups.entries()].map(async ([service, ids]) => {
        const params = new URLSearchParams({ tripIds: [...ids].join(','), cache: '1' });
        if (service === 'navigation') params.set('service', 'navigation');
        const response = await fetch(`/api/lines-shapes?${params.toString()}`, { cache: 'no-store' });
        return response.ok ? response.json() : [];
    }));
    const shapes = responses.flatMap(result => result.status === 'fulfilled' && Array.isArray(result.value) ? result.value : []);
    const byTrip = new Map(shapes.map(shape => [String(shape.trip_id || ''), shape]));
    (passages || []).forEach(p => { p.vehicle_progress = passageVehicleProgress(p, byTrip.get(String(p.trip_id || ''))); });
}

let passagesLoadToken = 0;

/** Normalizza un nome destinazione per il confronto tra real-time ACTV e
 *  headsign GTFS: minuscole, senza accenti, senza suffissi corsia ("b1",
 *  "a2"), senza parentesi finali, solo [a-z0-9]. */
function normalizeDestination(dest) {
    let d = String(dest || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s*\([^)]*\)\s*$/, '')
        .replace(/\s+[a-z]\d+$/, '')
        .replace(/[^a-z0-9]/g, '');
    return d;
}

/** Chiave linea+destinazione per individuare i passaggi già coperti dal real-time */
function lineDestKey(p) {
    const line = String(p.line || '').split('_')[0].toUpperCase();
    return `${line}|${normalizeDestination(p.destination)}`;
}

/** Minuti del giorno (0-1439): uniforma "24:15" GTFS a 75, "8'" a now+8 e
 *  "departure" a now: senza orario confrontabile il match ±10 min con i
 *  previsti scartava sempre tutti i candidati e il mezzo restava senza
 *  trip_id (niente distanza né stato fermate). */
function passageMinutes(p) {
    const time = String(p.time || '');
    const relative = time === 'departure' ? 0 : (/^\s*\d+\s*'\s*$/.test(time) ? parseInt(time, 10) : null);
    if (relative !== null) {
        const target = new Date();
        target.setMinutes(target.getMinutes() + relative);
        return target.getHours() * 60 + target.getMinutes();
    }
    const parts = time.split(':').map(Number);
    if (!Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
    return (parts[0] * 60 + parts[1]) % 1440;
}

/** Distanza circolare in minuti su orologio 24h (gestisce 23:55 vs 00:05). */
function minutesDistance(a, b) {
    if (a == null || b == null) return null;
    const d = Math.abs(a - b) % 1440;
    return Math.min(d, 1440 - d);
}

/** Unisce real-time e previsti: assegna i trip_id GTFS ai passaggi real-time
 *  e aggiunge le corse previste NON coperte dal real-time. */
function mergePassages(realtime, scheduled, activeTripIds = null) {
    // Non mutare il payload ACTV: serve conservarlo integro per rifare il
    // match quando arrivano gli ID esatti delle corse attive dal GTFS-RT.
    const result = Array.isArray(realtime) ? realtime.map(p => ({ ...p })) : [];
    const active = activeTripIds instanceof Set
        ? activeTripIds
        : new Set((activeTripIds || []).map(String));
    const scheduledByKey = new Map();
    (Array.isArray(scheduled) ? scheduled : []).forEach(p => {
        const key = lineDestKey(p);
        if (!scheduledByKey.has(key)) scheduledByKey.set(key, []);
        scheduledByKey.get(key).push(p);
    });
    // ID delle sotto-fermate della stazione corrente: a parità di orario
    // privilegia il candidato della direzione giusta (fermate unite 96+1096).
    const stationStopIds = new Set(String(stationId || '').split('-').filter(Boolean));
    // Un trip GTFS rappresenta una sola corsa: non puo essere assegnato a due
    // passaggi realtime diversi.
    const usedTripIds = new Set(result.map(p => String(p.trip_id || '')).filter(Boolean));
    const assignedTripIds = new Set();
    result.forEach(p => {
        if (p.trip_id) { assignedTripIds.add(String(p.trip_id)); return; }
        let candidates = (scheduledByKey.get(lineDestKey(p)) || [])
            .filter(candidate => candidate.trip_id && !usedTripIds.has(String(candidate.trip_id)));
        const targetMinutes = passageMinutes(p);
        // Un ID attivo puo riferirsi a una corsa vecchia. La sola presenza
        // nel feed veicoli non giustifica assegnazioni distanti un'ora.
        candidates = candidates.filter(candidate => {
            const distance = minutesDistance(passageMinutes(candidate), targetMinutes);
            return distance != null && distance <= 10;
        });
        const activeCandidates = candidates.filter(candidate => active.has(String(candidate.trip_id)));
        let candidate;
        if (activeCandidates.length > 0) {
            // Con i trip_id esatti di GTFS-RT si preserva l'ordine orario:
            // i ritardi di solito sono uniformi, quindi la coppia corretta
            // e' quella cronologica, non il nearest-neighbour.
            candidate = activeCandidates.slice().sort((a, b) =>
                (passageMinutes(a) ?? Infinity) - (passageMinutes(b) ?? Infinity))[0];
        } else {
            // Fallback euristico: vicinanza oraria; a parità vince la
            // sotto-fermata specifica (direzione corretta con fermate unite).
            candidate = candidates.slice().sort((a, b) => {
                const da = minutesDistance(passageMinutes(a), targetMinutes);
                const db = minutesDistance(passageMinutes(b), targetMinutes);
                if (da !== db) return (da ?? Infinity) - (db ?? Infinity);
                const sa = stationStopIds.has(String(a.gtfs_stop_id || a.stop || '')) ? 0 : 1;
                const sb = stationStopIds.has(String(b.gtfs_stop_id || b.stop || '')) ? 0 : 1;
                return sa - sb;
            })[0];
        }
        if (candidate) {
            usedTripIds.add(String(candidate.trip_id));
            assignedTripIds.add(String(candidate.trip_id));
            Object.assign(p, {
                trip_id: candidate.trip_id,
                gtfs_stop_id: candidate.gtfs_stop_id,
                stop_lat: candidate.stop_lat,
                stop_lon: candidate.stop_lon,
                scheduled_time: candidate.time
            });
        }
    });

    // Un passaggio previsto è "coperto" solo se il real-time ne mostra uno con
    // la stessa linea+destinazione entro ±10 minuti. Le corse successive della
    // stessa linea restano visibili.
    const COVER_TOLERANCE_MIN = 10;
    const nowDate = new Date();
    const nowMin = nowDate.getHours() * 60 + nowDate.getMinutes();
    const added = new Set();
    (Array.isArray(scheduled) ? scheduled : []).forEach(p => {
        const ld = lineDestKey(p);
        if (p.trip_id && assignedTripIds.has(String(p.trip_id))) return; // già fuso nel real-time
        const pMin = passageMinutes(p);
        // Orario programmato già trascorso e nessuna traccia realtime: la
        // corsa è già passata, non va elencata tra quelle in arrivo.
        if (pMin != null) {
            const signedDiff = ((pMin - nowMin + 720) % 1440 + 1440) % 1440 - 720;
            if (signedDiff < -5) return;
        }
        const coveredByRealtime = result.some(r =>
            r.real !== false &&
            lineDestKey(r) === ld &&
            // Senza orario nel realtime non si può confrontare: la chiave
            // resta coperta come nel comportamento precedente.
            (passageMinutes(r) == null ||
             (minutesDistance(passageMinutes(r), pMin) ?? Infinity) <= COVER_TOLERANCE_MIN));
        if (coveredByRealtime) return;

        // Se l'orario è relativo lo converto ad assoluto
        let time = p.time;
        if (time && time.includes("'")) {
            const now = new Date();
            const minutes = parseInt(time.replace("'", ""));
            const target = new Date(now.getTime() + minutes * 60000);
            time = target.toISOString().slice(11, 16); // formato HH:MM
        }

        const full = ld + '|' + (time || '');
        if (added.has(full)) return; // evita duplicati tra i previsti
        added.add(full);
        result.push(p);
    });

    return result;
}

/** Sciopero/servizio non monitorato: real-time vuoto ma corse previste esistono. */
function isLikelyStrike(realtime, scheduled) {
    // Il realtime deve aver risposto OK con lista vuota (null = errore di rete:
    // in quel caso non sappiamo nulla e non accusiamo uno sciopero).
    if (!Array.isArray(realtime) || realtime.length !== 0) return false;

    // Una singola corsa teorica non e' evidenza sufficiente: orari limite,
    // linee a chiamata e finestre a cavallo producono falsi positivi.
    if (!Array.isArray(scheduled) || scheduled.length < 2) return false;

    // Fra le 00:00 e le 05:00 il realtime ACTV smette di trasmettere anche
    // in condizioni normali: non e' uno sciopero.
    const hour = new Date().getHours();
    if (hour < 5) return false;

    return true;
}

/** Elenco fermate ACTV (id realtime tipo "1234-web-aut"), cache di sessione. */
let stopsListPromise = null;
function fetchAllRealtimeStopIds() {
    if (!stopsListPromise) {
        stopsListPromise = fetch('https://oraritemporeale.actv.it/aut/backend/page/stops', { cache: 'no-cache' })
            .then(r => (r.ok ? r.json() : []))
            .then(data => (Array.isArray(data) ? data : []).map(s => String(s.name || '')).filter(Boolean))
            .catch(() => []);
    }
    return stopsListPromise;
}

/**
 * Conferma incrociata dello sciopero: se il realtime e' vuoto anche su
 * altre fermate campionate, l'ipotesi regge; se una qualsiasi altra
 * fermata ha passaggi, questa e' solo non monitorata.
 */
async function confirmStrikeCrossCheck(sampleSize = 3) {
    try {
        const allIds = await fetchAllRealtimeStopIds();
        const currentIds = new Set(stationId.split('-').filter(Boolean));
        const pool = allIds.filter(id => !currentIds.has(id.replace(/-web-aut$/, '')));
        if (pool.length === 0) return false;

        // Campione distribuito sull'elenco, non solo le prime fermate.
        const step = Math.max(1, Math.floor(pool.length / sampleSize));
        const sample = [];
        for (let i = 0; i < pool.length && sample.length < sampleSize; i += step) {
            sample.push(pool[i]);
        }

        const results = await Promise.all(sample.map(async id => {
            try {
                const ctrl = new AbortController();
                const timeoutId = setTimeout(() => ctrl.abort(), 2500);
                const r = await fetch(`https://oraritemporeale.actv.it/aut/backend/passages/${id}`, {
                    cache: 'no-cache', signal: ctrl.signal
                });
                clearTimeout(timeoutId);
                if (!r.ok) return 'error';
                const data = await r.json();
                return Array.isArray(data) && data.length === 0 ? 'empty' : 'has';
            } catch (e) {
                return 'error';
            }
        }));

        // Sciopero solo se tutte le fermate campionate sono vuote;
        // errori di rete rendono il test inconclusivo (nessun banner).
        return results.length > 0 && results.every(r => r === 'empty');
    } catch (e) {
        return false;
    }
}

/** Recupera eventuali avvisi/comunicazioni per la fermata */
async function fetchNoticeboard() {
    if (!stationId) return null;

    try {
        const response = await fetch(`https://oraritemporeale.actv.it/aut/backend/page/${stationId}-web-aut`);
        if (!response.ok) return null;

        const data = await response.json();
        return data && data.text ? data.text : null;
    } catch (error) {
        return null;
    }
}

/**
 * Rendering e UI
 */

/** Carica e visualizza i passaggi (real-time + previsti uniti) e la bacheca */
async function loadPassages() {
    if (!stationId) return;
    const loadToken = ++passagesLoadToken;

    // Mostra subito i dati essenziali: avvisi e posizione mezzi non devono
    // bloccare il primo rendering della pagina.
    const noticePromise = fetchNoticeboard();
    const [realtime, scheduled, navigationPassages] = await Promise.all([
        fetchRealtimePassages(),
        fetchScheduledPassages(),
        fetchNavigationPassages()
    ]);
    if (loadToken !== passagesLoadToken) return;

    const loadingEl = document.getElementById('loading');
    const listContainer = document.getElementById('passages-list');

    if (loadingEl) loadingEl.style.display = 'none';

    const strike = isLikelyStrike(realtime, scheduled) && await confirmStrikeCrossCheck();

    // ── Bacheca ──
    const notes = [];
    if (strike) {
        notes.push({
            type: 'strike',
            html: `<strong>${actvT('js.stop.strike','Possibile sciopero o servizio non monitorato.')}</strong><br>` +
                  `${actvT('js.stop.noRt','I passaggi in tempo reale non sono disponibili: gli orari mostrati sono quelli previsti ')}` +
                  'e i bus potrebbero non passare.'
        });
    }
    renderBoard(notes);

    noticePromise.then(noticeText => {
        if (loadToken !== passagesLoadToken) return;
        const updatedNotes = notes.slice();
        // Un avviso che nomina lo sciopero merita lo stile di allerta.
        if (noticeText) updatedNotes.push({ type: /sciopero/i.test(noticeText) ? 'strike' : 'notice', html: noticeText });
        renderBoard(updatedNotes);
    });

    if (!listContainer) return;

    // Errore di rete reale (real-time null) e nessun dato previsto
    if (realtime === null && (!scheduled || scheduled.length === 0) && navigationPassages.length === 0) {
        listContainer.innerHTML = `<p class='text-center text-danger'>${actvT('js.stop.errData','Errore nel caricamento dei dati.')}</p>`;
        return;
    }

    const passages = mergePassages(realtime, scheduled);
    // Chiedi i mezzi per tutte le corse candidate, non solo per il primo match
    // euristico: il feed GTFS-RT restituisce trip_id esatti e disambigua le
    // corse quando il ritardo supera la loro distanza in orario.
    const candidateTripIds = scheduled.concat(navigationPassages).map(passage => passage.trip_id);
    const vehiclesPromise = fetchStopVehicles(candidateTripIds);

    if (passages.length === 0 && navigationPassages.length === 0) {
        const message = strike
            ? actvT('js.stop.noPassRt','Nessun passaggio in tempo reale (possibile sciopero). Vedi la bacheca.')
            : actvT('js.stop.noPass','Nessun passaggio previsto.');
        listContainer.innerHTML = `<p class='text-center text-muted'>${message}</p>`;
        return;
    }

    renderPassageLists(passages, navigationPassages, listContainer);

    // Registra ritardi nello storico (solo i passaggi real-time: real:false vengono ignorati)
    if (typeof recordPassageDelays !== 'undefined') {
        recordPassageDelays(passages, stationId, stationName);
    }

    updateFilter();

    // Arricchimento progressivo: quando arrivano i mezzi, aggiorna distanza
    // e fermate mancanti senza trattenere i dati fondamentali.
    vehiclesPromise.then(async vehicles => {
        if (loadToken !== passagesLoadToken) return;
        const activeTripIds = new Set((vehicles || []).map(vehicle => String(vehicle.trip_id || '')).filter(Boolean));
        if (activeTripIds.size && Array.isArray(realtime)) {
            const exactPassages = mergePassages(realtime, scheduled, activeTripIds);
            passages.splice(0, passages.length, ...exactPassages);
        }
        pageStopCoords = await fetchPageStopCoords();
        attachVehiclesToPassages(passages, vehicles);
        attachVehiclesToPassages(navigationPassages, vehicles);
        await enrichPassageProgress(passages.concat(navigationPassages));
        if (loadToken !== passagesLoadToken) return;
        renderPassageLists(passages, navigationPassages, listContainer);
        updateFilter();
    }).catch(error => console.warn('Errore arricchimento mezzi:', error));
}

function renderPassageLists(passages, navigationPassages, container) {
    if (!container) return;
    container.innerHTML = '';
    passages.forEach(passage => container.appendChild(createPassageCard(passage)));
    if (!navigationPassages.length) return;
    const heading = document.createElement('h3');
    heading.className = 'navigation-passages-heading';
    heading.textContent = '⛴ Navigazione';
    container.appendChild(heading);
    navigationPassages.forEach(passage => container.appendChild(createNavigationPassageCard(passage)));
}

/**
 * Bacheca: avvisi della fermata + eventuale news sciopero.
 * Collassabile in una bolla in basso a destra. Se non ci sono note, non
 * compare né la bacheca né la bolla.
 */
function ensureBoardBubble() {
    let bubble = document.getElementById('board-bubble');
    if (!bubble) {
        bubble = document.createElement('div');
        bubble.id = 'board-bubble';
        bubble.className = 'board-bubble';
        bubble.style.display = 'none';
        bubble.setAttribute('title', actvT('js.stop.board','Apri bacheca'));
        bubble.onclick = expandBoard;
        bubble.innerHTML = '<span class="board-bubble-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4a3 3 0 0 1 6 0M9 10h6M9 14h6"/></svg></span><span class="board-bubble-count"></span>';
        bubble.setAttribute('role', 'button');
        bubble.setAttribute('aria-label', actvT('js.stop.boardOpen','Apri bacheca avvisi'));
        document.body.appendChild(bubble);
    }
    return bubble;
}

function renderBoard(notes) {
    const container = document.getElementById('noticeboard');
    const bubble = ensureBoardBubble();
    if (!container) return;

    if (!notes || notes.length === 0) {
        container.innerHTML = '';
        bubble.style.display = 'none';
        return;
    }

    const NOTE_ICONS = {
        strike: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2.5 19.5h19L12 3Zm0 7v4m0 3.5h.01"/></svg>',
        notice: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></svg>'
    };

    const notesHtml = notes.map(n => `
        <div class="board-note board-note-${n.type || 'notice'}">
            <span class="board-note-icon">${NOTE_ICONS[n.type] || NOTE_ICONS.notice}</span>
            <div class="board-note-text">${n.html}</div>
        </div>`
    ).join('');

    container.innerHTML = `
        <div class="board-card" id="board-card" role="region" aria-label="${actvT('js.stop.boardTitle','Bacheca avvisi')}">
            <div class="board-header">
                <span class="board-title">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4a3 3 0 0 1 6 0M9 10h6M9 14h6"/></svg>
                    Bacheca
                </span>
                <button class="board-collapse" onclick="collapseBoard()" aria-label="Riduci bacheca">&minus;</button>
            </div>
            <div class="board-body">${notesHtml}</div>
        </div>`;

    const countEl = bubble.querySelector('.board-bubble-count');
    if (countEl) countEl.textContent = notes.length;

    // Rispetta lo stato collassato scelto dall'utente (persiste tra i refresh)
    const collapsed = sessionStorage.getItem('board_collapsed') === '1';
    const card = document.getElementById('board-card');
    if (collapsed) {
        if (card) card.style.display = 'none';
        bubble.style.display = 'flex';
    } else {
        if (card) card.style.display = '';
        bubble.style.display = 'none';
    }
}

function collapseBoard() {
    sessionStorage.setItem('board_collapsed', '1');
    const card = document.getElementById('board-card');
    const bubble = ensureBoardBubble();
    if (card) card.style.display = 'none';
    bubble.style.display = 'flex';
}

function expandBoard() {
    sessionStorage.setItem('board_collapsed', '0');
    const card = document.getElementById('board-card');
    const bubble = document.getElementById('board-bubble');
    if (card) card.style.display = '';
    if (bubble) bubble.style.display = 'none';
}

/** Crea l'elemento DOM per un singolo passaggio */
function createPassageCard(p) {
    const lineNameRaw = p.line || "";
    const destination = p.destination || actvT('js.stop.destUnk','Destinazione ignota');
    const time = p.time;
    const isReal = p.real;
    const stop = p.stop || stationId;
    const lineId = p.lineId;
    const routeColor = String(p.route_color || p.color || '').trim();
    const routeTextColor = String(p.route_text_color || '').trim();
    const routeColorStyle = /^#?[0-9a-f]{6}$/i.test(routeColor) || /^#?[0-9a-f]{6}$/i.test(routeTextColor)
        ? ' style="' + (/^#?[0-9a-f]{6}$/i.test(routeColor) ? 'background-color:#' + routeColor.replace('#', '') + ';' : '') + (/^#?[0-9a-f]{6}$/i.test(routeTextColor) ? 'color:#' + routeTextColor.replace('#', '') + ';' : '') + '"' : '';

    // Parsing nome linea (es. "7E_US" -> "7E")
    const [lineName, lineTag] = lineNameRaw.split("_");

    // Determina colore badge
    let badgeColor = "badge-red";
    if (["US", "UN", "EN"].includes(lineTag)) badgeColor = "badge-blue";
    if (lineName.startsWith("N")) badgeColor = "badge-night";

    // HTML del tempo (Real-time vs Programmato)
    const timeDisplay = time === "departure" ? "Ora" : time;
    const timeHtml = isReal
        ? `<div class="d-flex align-items-center">
             <div class="real-time-indicator"></div>
             <span class="time-badge real-time">${timeDisplay}</span>
           </div>`
        : `<span class="time-badge scheduled">${timeDisplay}</span>`;

    const div = document.createElement('div');
    div.className = 'passage-card';
    div.style.cursor = 'pointer';
    div.dataset.line = lineName;
    const cardStopId = p.gtfs_stop_id ?? p.stop;
    if (cardStopId != null) div.dataset.stopId = String(cardStopId);

    div.onclick = async () => {
        const timingPoint = p.timingPoints[p.timingPoints.length - 1];
        const timeStr = isReal ? `${time} min` : time;

        // Persistenza dati per la pagina dettagli
        sessionStorage.setItem('timedStop', timingPoint.stop);
        sessionStorage.setItem('busTrack', lineName);
        sessionStorage.setItem('realTime', timingPoint.time);
        sessionStorage.setItem('contextIsRealtime', isReal ? '1' : '0');
        sessionStorage.setItem('lastStop', destination);
        sessionStorage.setItem('lineId', lineId);
        sessionStorage.setItem('tripDetails_selectedStop', stationId);

        // mergePassages ha gia associato questa specifica corsa al GTFS. Il
        // resolver resta solo come fallback per payload privi di trip_id.
        const dow = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
        let day = dow[new Date().getDay()];

        let myParams = new URLSearchParams({
            rtable: 'true',
            time: timingPoint.time,
            busTrack: lineName,
            busDirection: destination,
            day: day,
            stop: timingPoint.stop,
            lineId: lineId,
            limit: 50
        });
        let url = `https://bussola.test/api/gtfs-identify?${myParams.toString()}`;
        sessionStorage.setItem('tripDetails_url', url);


        // stopId identifica la fermata interrogata: anche l'orario passato
        // al resolver deve essere quello iniziale del feed, non il capolinea.
        const resolutionPoint = p.timingPoints?.[0] || timingPoint;
        const tripId = p.trip_id || await fetchTripId(
            lineName,
            destination,
            day,
            resolutionPoint.time,
            resolutionPoint.stop,
            lineId,
            stationId
        );

        if (!tripId) {
            errorPopup(actvT('js.stop.tripUnk','Impossibile identificare con certezza questa corsa.'));
            return;
        }

        const params = new URLSearchParams({
            tripId: tripId,
            stopId: stationId,
            contextStop: timingPoint.stop,
            contextTime: timingPoint.time,
            contextDestination: destination,
            contextLineId: lineId,
            contextRealtime: isReal ? '1' : '0'
        });

        window.location.href = `/trip-details?${params.toString()}`;
    };

    div.innerHTML = `
        <div class="d-flex align-items-center">
            <div class="line-badge ${badgeColor}"${routeColorStyle}>${lineName}</div>
            <div class="passage-info">
                <span class="passage-dest"><b>${destination}</b></span><br/>
                <span class="passage-meta">Presso <b>${stop}</b></span>
                ${vehicleInfoHtml(p)}
            </div>
        </div>
        <div class="passage-time-column">${timeHtml}</div>
    `;

    return div;
}

async function fetchTripId(busTrack, busDirection, day, time, stop, lineId, stopId = null) {
    let text = '';
    try {
        const params = new URLSearchParams({
            return: 'true',
            time: time,
            busTrack: busTrack,
            busDirection: busDirection,
            day: day,
            stop: stop,
            lineId: lineId
        });
        if (stopId) params.set('stopId', stopId);
        let url = `/api/gtfs-identify?${params.toString()}`;
        //console.log("https://bussola.test"+url);

        const response = await fetch(url);
        text = await response.text();

        if (!response.ok) throw new Error("Error" + text);

        const data = JSON.parse(text);
        if (data.error) {
            console.warn("Errore fetchTripId:", data);
            // errorPopup(data.error);
        }
        return data.trip_id;

    } catch (e) {
        console.error("Errore fetchTripId:", e);
        errorPopup(text);
        return null;
    }
}

/** Legge una selezione filtro da sessionStorage come array di stringhe.
 *  Migra il vecchio formato (nome linea singolo) in array. */
function getFilterSelection(key) {
    const raw = sessionStorage.getItem(key);
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
        if (parsed == null || parsed === '') return [];
        return [String(parsed)];
    } catch {
        return raw === '' ? [] : [raw];
    }
}

function setFilterSelection(key, values) {
    if (!values.length) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(values));
}

/** Gestione filtri: linee selezionabili in multipla (checkbox-like) e
 *  filtro opzionale per stopId quando la fermata aggrega piu' sotto-fermate. */
function updateFilter() {
    const passageCards = document.querySelectorAll('.passage-card');
    const filterContainer = document.getElementById('filter-container');

    if (!filterContainer) return;

    // Raccoglie le linee e gli stopId unici presenti
    const linesFound = [];
    const stopsFound = [];
    passageCards.forEach(card => {
        const badge = card.querySelector('.line-badge');
        const name = card.dataset.line || badge?.innerText || '';
        const colorClass = Array.from(badge?.classList || [])
            .find(c => c.startsWith('badge-'))?.split('-')[1] || 'red';
        if (name && !linesFound.find(l => l.name === name)) {
            linesFound.push({ name, color: colorClass });
        }
        const stopId = card.dataset.stopId;
        if (stopId && !stopsFound.includes(stopId)) stopsFound.push(stopId);
    });

    const showLineFilters = linesFound.length > 1;
    const showStopFilters = stopsFound.length > 1;

    if (!showLineFilters && !showStopFilters) {
        filterContainer.innerHTML = '';
        passageCards.forEach(c => c.classList.remove('hidden'));
        return;
    }

    // Elimina selezioni ormai impossibili (linea/fermata sparita dalla lista)
    let lineFilter = getFilterSelection('filter').filter(v => showLineFilters && linesFound.some(l => l.name === v));
    let stopFilter = getFilterSelection('stop_filter').filter(v => showStopFilters && stopsFound.includes(v));
    setFilterSelection('filter', lineFilter);
    setFilterSelection('stop_filter', stopFilter);

    const toggle = (key, value, selection) => {
        const next = selection.includes(value)
            ? selection.filter(v => v !== value)
            : selection.concat(value);
        setFilterSelection(key, next);
        updateFilter();
    };

    filterContainer.innerHTML = '';
    if (showLineFilters) {
        linesFound.forEach(line => {
            const btn = document.createElement('div');
            btn.className = `filter-box box-${line.color} ${lineFilter.includes(line.name) ? 'selected' : ''}`;
            btn.innerText = line.name;
            btn.setAttribute('role', 'checkbox');
            btn.setAttribute('aria-checked', lineFilter.includes(line.name) ? 'true' : 'false');
            btn.onclick = () => toggle('filter', line.name, getFilterSelection('filter'));
            filterContainer.appendChild(btn);
        });
    }
    if (showStopFilters) {
        if (showLineFilters) {
            const sep = document.createElement('div');
            sep.className = 'filter-separator';
            filterContainer.appendChild(sep);
        }
        stopsFound.forEach(stopId => {
            const btn = document.createElement('div');
            btn.className = `filter-box box-stop ${stopFilter.includes(stopId) ? 'selected' : ''}`;
            btn.innerText = `#${stopId}`;
            btn.title = `${actvT('js.stop.stop','Fermata')} ${stopId}`;
            btn.setAttribute('role', 'checkbox');
            btn.setAttribute('aria-checked', stopFilter.includes(stopId) ? 'true' : 'false');
            btn.onclick = () => toggle('stop_filter', stopId, getFilterSelection('stop_filter'));
            filterContainer.appendChild(btn);
        });
    }

    // La riga filtri è scrollabile orizzontalmente: se resta uno scrollLeft
    // residuo la prima chip appare tagliata a metà ("non allineata").
    filterContainer.scrollLeft = 0;

    // Applica i filtri alla lista (AND tra gruppi, OR dentro lo stesso gruppo)
    let hasMatch = false;
    passageCards.forEach(card => {
        const badge = card.querySelector('.line-badge');
        const name = card.dataset.line || badge?.innerText || '';
        const matchLine = !lineFilter.length || lineFilter.includes(name);
        const matchStop = !stopFilter.length || stopFilter.includes(card.dataset.stopId || '');
        const isVisible = matchLine && matchStop;
        card.classList.toggle('hidden', !isVisible);
        if (isVisible) hasMatch = true;
    });

    // Combinazione senza risultati: azzera i filtri invece di mostrare il vuoto
    if (!hasMatch && (lineFilter.length || stopFilter.length)) {
        sessionStorage.removeItem('filter');
        sessionStorage.removeItem('stop_filter');
        updateFilter();
    }
}

/**
 * Notifiche Ritardi per questa fermata
 */

async function toggleStopNotifications() {
    if (!stationId || typeof enableNotifications === 'undefined') return;
    const panel = document.getElementById('notification-panel');
    if (!panel) return;
    if (panel.style.display === 'block') return closeNotificationPanel();
    if (!await enableNotifications()) return;
    addMonitoredStop(stationId, stationName || `${actvT('js.stop.stop','Fermata')} ${stationId}`, window.ACTV_STOP_SERVICE);
    const settings = document.getElementById('stop-alert-settings');
    if (settings) settings.href = '/profile?alertStop=' + encodeURIComponent(stationId);
    panel.style.display = 'block';
    updateNotifyButton();
    updateThresholdButtons();
}

function disableStopNotifications() {
    removeMonitoredStop(stationId);
    closeNotificationPanel();
    updateNotifyButton();
}

function closeNotificationPanel() {
    const panel = document.getElementById('notification-panel');
    if (panel) panel.style.display = 'none';
    document.getElementById('notify-btn')?.setAttribute('aria-expanded', 'false');
}

function setThreshold(minutes) {
    if (typeof setDelayThreshold !== 'undefined') {
        setDelayThreshold(minutes);
    }
    updateThresholdButtons();
}

function updateNotifyButton() {
    const btn = document.getElementById('notify-btn');
    if (!btn) return;

    const monitored = typeof isStopMonitored !== 'undefined' && isStopMonitored(stationId);
    btn.classList.toggle('notify-active', monitored);
    btn.setAttribute('aria-expanded', String(document.getElementById('notification-panel')?.style.display === 'block'));
    btn.title = monitored ? actvT('js.notif.manage','Gestisci notifiche') : actvT('js.notifOn','Attiva notifiche ritardi');
    btn.setAttribute('aria-label', btn.title);
}

function updateThresholdButtons() {
    const current = typeof getDelayThreshold !== 'undefined' ? getDelayThreshold() : 5;
    document.querySelectorAll('.threshold-btn').forEach(btn => {
        const val = parseInt(btn.textContent, 10);
        btn.classList.toggle('active', val === current);
        btn.setAttribute('aria-pressed', String(val === current));
    });
}

/**
 * Tab Switching
 */
let linesLoaded = false;

function switchTab(tabName) {
    document.querySelectorAll('.stop-tab').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-content').forEach(tab => {
        tab.classList.toggle('active', tab.id === `tab-${tabName}`);
    });

    if (tabName === 'lines' && !linesLoaded) {
        linesLoaded = true;
        loadStopLines();
    }
}

/**
 * Linee e Orari
 */
async function loadStopLines() {
    if (!stationId) return;

    const loadingEl = document.getElementById('lines-loading');
    const listEl = document.getElementById('lines-list');
    const emptyEl = document.getElementById('lines-empty');

    try {
        const now = new Date().toTimeString().slice(0, 5);
        const params = new URLSearchParams({ stop: stationId.split('-')[0], time: now });
        const response = await fetch(`/api/stop-lines?${params.toString()}`);

        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const data = await response.json();

        if (loadingEl) loadingEl.style.display = 'none';

        if (data.success && data.lines && data.lines.length > 0) {
            renderStopLines(data.lines, listEl);
        } else {
            if (emptyEl) emptyEl.style.display = 'block';
        }
    } catch (error) {
        console.error('Errore caricamento linee:', error);
        if (loadingEl) loadingEl.style.display = 'none';
        if (listEl) listEl.innerHTML = `<p class='text-center text-danger'>${actvT('js.stop.errLines','Errore nel caricamento delle linee.')}</p>`;
    }
}

function renderStopLines(lines, container) {
    if (!container) return;

    container.innerHTML = lines.map(line => {
        const [lineName, lineTag] = (line.route_short_name || '').split('_');

        let badgeClass = 'badge-red';
        if (['US', 'UN', 'EN'].includes(lineTag)) badgeClass = 'badge-blue';
        if (lineName && lineName.startsWith('N')) badgeClass = 'badge-night';

        const departuresHtml = line.departures.map(dep =>
            `<div class="line-departure">
                <span class="dep-time">${dep.time}</span>
                <span class="dep-dest">${dep.destination}</span>
            </div>`
        ).join('');

        return `
            <div class="line-card">
                <div class="line-card-header">
                    <div class="line-badge ${badgeClass}" style="${line.route_color ? 'background-color:' + line.route_color + ';' : ''}${line.route_text_color ? 'color:' + line.route_text_color + ';' : ''}">${lineName || line.route_short_name}</div>
                    <div class="line-card-name">${line.route_long_name || ''}</div>
                </div>
                <div class="line-departures">
                    <div class="departures-header">
                        <span>Orario</span>
                        <span>Direzione</span>
                    </div>
                    ${departuresHtml}
                </div>
            </div>
        `;
    }).join('');
}

/** Condividi widget */
function shareWidget() {
    if (typeof showWidgetDialog !== 'undefined') {
        showWidgetDialog(stationId, stationName);
    }
}

/** Inizializzazione pagina */
async function init() {
    if (!stationId) {
        const nameEl = document.getElementById('station-name');
        if (nameEl) nameEl.innerText = actvT('js.stop.errId','Errore: ID mancante');
        const loadingEl = document.getElementById('loading');
        if (loadingEl) loadingEl.style.display = 'none';
        return;
    }

    // Imposta info intestazione. Alcuni consumer/test caricano il modulo senza
    // il markup completo della pagina: l'assenza di un elemento non deve
    // interrompere il caricamento delle funzioni della fermata.
    const stationNameEl = document.getElementById('station-name');
    const stationIdEl = document.getElementById('station-id');
    if (stationNameEl) stationNameEl.innerText = stationName || `${actvT('js.stop.stop','Fermata')} ${stationId}`;
    if (stationIdEl) stationIdEl.innerText = stationId;

    updateFavoriteButton();
    updateNotifyButton();

    // Primo caricamento
    await loadPassages();

    // Refresh automatico ogni 15 secondi
    setInterval(loadPassages, 15000);
}

// Non aspettare immagini, font e script terzi: intestazione e richieste dati
// partono appena il DOM è pronto.
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

// Export per Jest
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { getFavorites, isFavorite, toggleFavorite, updateFavoriteButton, createPassageCard, updateNotifyButton, switchTab, renderStopLines, mergePassages, isLikelyStrike, lineDestKey, passageDistanceMeters, passageVehicleLabel, stationDistanceMeters, attachVehiclesToPassages, passageVehicleProgress };
}
