/**
 * Gestione della visualizzazione dei passaggi per una specifica corsa (trip).
 * Gestisce l'integrazione tra dati statici GTFS e dati real-time ACTV.
 *
 * REFACTORING NOTE:
 * - `stopId` (URL param) è stato rinominato in `currentStopId` nello state per indicare
 *   che è la fermata SELEZIONATA dall'utente, non necessariamente la posizione attuale del bus.
 * - La logica di visualizzazione ora tenta di mostrare i dati real-time anche per le fermate
 *   precedenti a quella selezionata.
 */

let state = {
    lineFull: null,      // Esempio: "5E_..."
    line: null,          // Esempio: "5E"
    tag: null,           // Esempio: "U", "N", etc.
    destination: null,   // Destinazione corsa
    currentStopId: null, // ID della fermata SELEZIONATA dall'utente (la visualizzazione è centrata qui)
    arrivalTime: null,   // Orario di arrivo alla fermata selezionata
    tripId: null,        // ID univoco della corsa nel GTFS
    today: null,         // Giorno della settimana (es. "monday")
    stopsGTFS: [],       // Lista fermate da GTFS (statico)
    stopsJSON: [],       // Lista fermate da Real-Time
    mergedStops: [],     // Lista fermate merge
    rtFeedTripId: null,  // trip_id dell'entita' tripUpdates GTFS-RT associata alla corsa
    rtVehicleId: null,   // vehicle_id del mezzo della corsa (da tripUpdates)
    rtTimelineSource: null, // 'gtfs-rt' | 'passages': sorgente della timeline RT
    tripContext: null    // Contesto originale usato per identificare la corsa
};
let firstIteration = {
    refresh: true,
    scroll: true
};
let tripMap = null;
let tripMapVehicleMarker = null;
let tripMapRefreshTimer = null;
let tripMapShape = null;
let tripMapGeometry = [];
let tripMapRemainingRoute = null;
let tripMapCompletedRoute = null;
let tripMapStopMarkers = new Map();
let tripMapUserMarker = null;
let tripMapUserAccuracy = null;
let tripMapGeoWatchId = null;
let tripMapSelectedStopId = null;
let tripMapStops = [];
let tripMapProgress = null;
let tripMapNextStopScrolled = false;
let tripDetailsRefreshTimer = null;
let tripMapVehiclePosition = null;
let tripMapVehicleKey = null;
let tripMapStopProgress = [];
let tripMapVehicleSequence = null;
let tripMapVehicleGuessed = false;
let tripMapVehicleRefreshing = false;
let tripMapVehicleObservedAt = null;
let tripDetailsRefreshing = false;
let tripMapGeometryPromise = null;
let tripMapNearbyMarkers = new Map();
let tripMapAllVehicles = [];
let tripAlertNear = false;
const NEARBY_BUS_RADIUS_M = 500;
const TRIP_TRACK_RADIUS_M = 200;
const TRIP_ALERT_DISTANCE_KEY = 'tripMap_alertDistanceM';
const TRIP_VEHICLE_REFRESH_INTERVAL = 10000;
const MIN_TRIP_VEHICLE_MOTION_MS = 900;
const instantTripVehicleMotion = {
    move(marker, target) { marker?.setLatLng?.(target); },
    cancel() {},
    cancelAll() {}
};
const tripVehicleMotion = globalThis.ACTVVehicleMotion?.createController({ duration: TRIP_VEHICLE_REFRESH_INTERVAL }) || instantTripVehicleMotion;

function tripMotionNow() {
    return globalThis.performance?.now?.() ?? Date.now();
}

function tripMotionDeadline() {
    return tripMotionNow() + Math.max(MIN_TRIP_VEHICLE_MOTION_MS, TRIP_VEHICLE_REFRESH_INTERVAL);
}

function updateOpenTripPopup(marker) {
    const popup = marker?.getPopup?.();
    if (popup?.isOpen?.()) popup.update();
}

document.addEventListener('DOMContentLoaded', async () => {
    const urlParams = new URLSearchParams(window.location.search);

    state.tripId = urlParams.get('tripId');
    state.service = state.tripId?.startsWith('NAV_') ? 'navigation' : 'automobilistico';
    if (state.service === 'navigation') state.line = urlParams.get('line');


    /* state.lineFull = urlParams.get('line');
    state.line = state.lineFull?.split('_')[0];
    state.tag = state.lineFull?.split('_')[1];
    state.destination = urlParams.get('dest');

    // "stopId" nell'URL rappresenta la fermata cliccata dall'utente
    state.currentStopId = urlParams.get('stopId');
    state.arrivalTime = urlParams.get('time'); */

    TRIP_PAGE_VIEW = document.body?.dataset?.tripView === 'map' ? 'map' : 'stops';
    init();
    window.addEventListener('hashchange', syncTripView);
    syncTripView();
    document.querySelector('.trip-map-stops-header')?.addEventListener('click', () => {
        document.querySelector('.trip-map-stops')?.classList.toggle('collapsed');
    });
    // Il pulsante di chiusura della mappa porta a /trip-details: se ci siamo
    // arrivati da li', torna indietro nello storico invece di impilare una
    // seconda copia della pagina (altrimenti il back di trip-details rimanda
    // alla mappa e le due pagine si rimbalzano a vicenda).
    document.querySelector('.trip-map-close')?.addEventListener('click', event => {
        let fromDetails = false;
        try {
            const ref = new URL(document.referrer);
            fromDetails = ref.origin === location.origin && ref.pathname === '/trip-details';
        } catch (e) { /* nessun referrer */ }
        event.preventDefault();
        if (fromDetails && history.length > 1) history.back();
        else location.replace(event.currentTarget.getAttribute('href'));
    });
});

/** Inizializzazione della pagina */
function renderAvailableTripData() {
    if (!Array.isArray(state.stopsGTFS) || !state.stopsGTFS.length) return;
    state.mergedStops = mergeStops();
    renderTimeline();
}

async function init() {
    const dow = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
    state.today = dow[new Date().getDay()];
    const urlParams = new URLSearchParams(window.location.search);

    // Recupero info contestuali dalla sessione (usati per identificare univocamente la corsa)
    const contextValue = (urlKey, storageKey) =>
        urlParams.get(urlKey) || sessionStorage.getItem(storageKey) || null;
    const trackName = contextValue('contextLine', 'busTrack');
    const lastStop = contextValue('contextDestination', 'lastStop');
    const timedStop = contextValue('contextStop', 'timedStop');
    const realTime = contextValue('contextTime', 'realTime');
    const lineId = contextValue('contextLineId', 'lineId');
    const isRealtime = contextValue('contextRealtime', 'contextIsRealtime');
    state.tripContext = {
        stop: timedStop,
        time: realTime,
        destination: lastStop,
        lineId,
        // null = provenienza ignota (link vecchi); true/false = la card cliccata
        // mostrava una stima RT o un orario programmato
        realtime: isRealtime == null ? null : isRealtime === '1'
    };

    state.currentStopId = urlParams.get('stopId') || sessionStorage.getItem('tripDetails_selectedStop');

    const infoPromise = (async () => {
        if (state.service === 'navigation') return null;
        const data = await unpackTripId(state.tripId);
        if (!data || data.error) return null;
        state.line = data.bus_track;
        state.destination = data.bus_direction;
        state.tag = data.line_tag;
        state.lineFull = state.line + "_" + state.tag;
        updateHeader();
        updateTripMapHeader();
        return data;
    })();

    const gtfsPromise = (async () => {
        state.stopsGTFS = await fetchGTFSStops(state.tripId);
        if (state.service === 'navigation') {
            state.destination = state.stopsGTFS?.at(-1)?.stop_name;
            state.currentStopId ||= pickDefaultStopId(state.stopsGTFS || []);
            updateHeader();
            updateTripMapHeader();
        } else initRideReminder();
        renderAvailableTripData();
        return state.stopsGTFS;
    })();

    const realtimePromise = Promise.all([infoPromise, gtfsPromise]).then(async ([info]) => {
        if (!info) return [];
        // Senza stopId nell'URL/sessione: centra la vista sulla prima fermata
        // ancora da servire (o sull'ultima se la corsa e' gia' conclusa),
        // cosi' il realtime e lo stato passato/attuale funzionano comunque.
        if (!state.currentStopId) state.currentStopId = pickDefaultStopId(state.stopsGTFS);
        if (!state.currentStopId) return [];
        state.stopsJSON = await fetchTripStopsTimeline();
        firstIteration.refresh = false;
        await refreshData(false);
        return state.stopsJSON;
    }).catch(error => {
        console.error('Caricamento realtime fallito:', error);
        return [];
    });

    if (!state.tripId) {
        console.error("Impossibile identificare il Trip ID.");
    }

    // Nessuna delle richieste blocca le altre. Il refresh periodico parte
    // quando il primo tentativo realtime e terminato, anche se senza dati.
    realtimePromise.finally(() => {
        clearInterval(tripDetailsRefreshTimer);
        if (state.service === 'navigation') return;
        tripDetailsRefreshTimer = setInterval(() => refreshData(true), 25000);
    });

    Promise.allSettled([infoPromise, gtfsPromise]).then(() => {
        if (state.destination && lastStop && state.destination !== lastStop) {
            console.warn('Destinazione GTFS diversa dal contesto selezionato', {
                destination: state.destination,
                requestedDestination: lastStop
            });
        }
    });

    initTripAlert();
}

async function unpackTripId(tripId) {
    let text = '';
    try {
        const params = new URLSearchParams({
            return: 'true',
            tripId: tripId
        });
        let url = `/api/gtfs-resolve?${params.toString()}`;
        // console.log("https://bussola.test"+url);

        const response = await fetch(url);
        text = await response.text();

        if (!response.ok) throw new Error("Error" + text);

        const data = JSON.parse(text);
        if (data.error) {
            console.warn("Errore fetchTripId:", data);
            // errorPopup(data.error);
        }

        return data;

    } catch (e) {
        console.error("Errore fetchTripId:", e);
        errorPopup(text);
        return null;
    }
}

/** Utility per calcolare minuti mancanti */
function formatMinutesRemaining(timeString) {
    if (!timeString || !timeString.includes(':')) return timeString;

    const now = new Date();
    const [h, m] = timeString.split(':').map(Number);

    // Creiamo l'oggetto target per oggi
    const target = new Date(now);
    target.setHours(h, m, 0, 0);

    // --- GESTIONE CAMBIO DATA ---
    // Se la differenza è superiore a 12 ore nel passato, assumiamo sia domani.
    // Se la differenza è superiore a 12 ore nel futuro, assumiamo fosse ieri (opzionale).
    const dodiciOreInMs = 12 * 60 * 60 * 1000;
    const diffMs = target - now;

    if (diffMs < -dodiciOreInMs) {
        // Esempio: sono le 23:00, target è "01:00". Aggiungiamo un giorno.
        target.setDate(target.getDate() + 1);
    } else if (diffMs > dodiciOreInMs) {
        // Esempio: sono le 01:00, target è "23:00". Togliamo un giorno.
        target.setDate(target.getDate() - 1);
    }

    const diffTotalMin = Math.trunc((target - now) / 60000);
    const absMin = Math.abs(diffTotalMin);
    const hours = Math.floor(absMin / 60);
    const mins = absMin % 60;

    // --- FORMATTAZIONE OUTPUT ---
    if (diffTotalMin === 0) return "< 1 min";

    if (diffTotalMin > 0) {
        // Futuro
        return diffTotalMin < 60
            ? `${diffTotalMin} min`
            : `${hours} h ${mins} min`;
    } else {
        // Passato
        return absMin < 60
            ? `Orario trascorso da ${absMin} min`
            : `Orario trascorso da ${hours} h ${mins} min`;
    }
}

/** Recupera il Trip ID univoco */
async function fetchTripId(busTrack, busDirection, day, time, stop, lineId, stopId = null, excludeTripIds = []) {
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
        if (stopId && stopId !== 'null') {
            params.append('stopId', stopId);
        }
        if (excludeTripIds.length) params.append('excludeTripIds', excludeTripIds.join(','));
        let url = `/api/gtfs-identify?${params.toString()}`;
        // console.log("https://bussola.test"+url);

        const response = await fetch(url);
        text = await response.text();
        if (!response.ok) throw new Error("Error" + text);

        const data = JSON.parse(text);
        if (data.error) {
            console.warn("Errore fetchTripId:", data);
            errorPopup(`${data.error}, <br> ${JSON.stringify(data.params)} <br> <a href="${data.link}" target="_blank">Link</a>`);
            return null;
        }
        return data.trip_id;

    } catch (e) {
        console.error("Errore fetchTripId:", e);
        // Solo errori HTTP con corpo meritano un toast: un fetch fallito a
        // livello di rete e' transitorio e coperto dai fallback/retry.
        if (text) errorPopup("Errore fetchTripId: \"" + text + "\"");
        return null;
    }
}

/** Aggiorna i dati in tempo reale e ridisegna la lista */
async function refreshData(fetchRealtime = true) {
    if (tripDetailsRefreshing) return;
    tripDetailsRefreshing = true;
    try {
        if (fetchRealtime && state.currentStopId && state.line) {
            state.stopsJSON = await fetchTripStopsTimeline();
            firstIteration.refresh = false;
        }

        if (tripMapVehicleObservedAt && Date.now() / 1000 - tripMapVehicleObservedAt > 120) clearTripVehicle();

        // Cerca se la fermata SELEZIONATA è nella lista GTFS
        const selectedIds = String(state.currentStopId || '').split('-').filter(Boolean);
        const selectedStopInGTFS = state.stopsGTFS.find(s =>
            selectedIds.includes(s.stop_id.toString())
        );

        state.arrivalTime = null;
        if (selectedStopInGTFS) {
            const selectedStopKey = normalizeStopName(selectedStopInGTFS.stop_name);
            const rtStop = state.stopsJSON.find(s => normalizeStopName(s.stop) === selectedStopKey);
            if (rtStop && rtStop.isRealtime !== false) {
                state.arrivalTime = rtStop.time;
            }
        }

        updateHeader();

        state.mergedStops = mergeStops();

        const unmatchedRealtimeStops = state.mergedStops
            .filter(stop => stop.hasRealTime && !stop.hasGTFS)
            .map(stop => ({ stop: stop.stop, time: stop.arrival_time }));
        if (unmatchedRealtimeStops.length) {
            console.warn('Realtime stops without GTFS match', {
                tripId: state.tripId,
                line: state.line,
                destination: state.destination,
                currentStopId: state.currentStopId,
                gtfsStopCount: state.stopsGTFS.length,
                realtimeStopCount: state.stopsJSON.length,
                gtfsLastStop: state.stopsGTFS[state.stopsGTFS.length - 1]?.stop_name ?? null,
                realtimeLastStop: state.stopsJSON[state.stopsJSON.length - 1]?.stop ?? null,
                stops: unmatchedRealtimeStops
            });
        }

        // Try to get real time for previous stops
        getPreviousStopsRealTime();

        // Le fermate GTFS possono arrivare dopo la shape: ricollega la
        // proiezione usata per visitato/distanze.
        if (tripMapGeometry.length && !tripMapStops.length && state.stopsGTFS.length) {
            tripMapStops = state.stopsGTFS;
            tripMapStopProgress = projectOrderedMapStops(tripMapStops, tripMapGeometry);
        }

        // console.log(state.mergedStops);


        renderTimeline();
        if (tripMapStops.length) renderMapStops(tripMapStops);
        // Posizione GTFS-RT della corsa: alimenta il pallino mappa, lo stato
        // "superata" e la distanza bus-fermata mostrata nella timeline.
        void refreshTripVehicle();
    } catch (error) {
        console.error("Refresh fallito:", error);
    } finally {
        tripDetailsRefreshing = false;
    }
}

/** Inizializza o aggiorna l'elemento Header */
function updateHeader() {
    const lineEl = document.getElementById('line-number');
    const destEl = document.getElementById('direction-name');
    const timeTextEl = document.getElementById('time-text');
    const timeContainer = document.getElementById('time-container');

    if (lineEl) {
        lineEl.innerText = state.line || '--';
        let badgeClass = 'badge-red';
        if (state.line?.includes('N')) badgeClass = 'badge-night';
        else if (["US", "UN", "EN"].includes(state.tag)) badgeClass = 'badge-blue';
        lineEl.className = `line-box line-badge ${badgeClass}`;
    }

    if (destEl) {
        destEl.innerText = String(state.destination ?? '').replace(/\\/g, '') || 'Sconosciuta';
    }

    if (state.arrivalTime && timeTextEl) {
        if (timeContainer) timeContainer.style.display = 'flex';

        if (state.arrivalTime === 'departure') {
            timeTextEl.innerText = actvT('js.td.departing','In partenza');
        } else {
            timeTextEl.innerText = formatMinutesRemaining(state.arrivalTime);
        }
    } else {
        if (timeContainer) timeContainer.style.display = 'none';
        if (timeTextEl) timeTextEl.innerText = '';
    }
    updateScheduleInfo();
}

/** Sotto i minuti mancanti: orario di arrivo previsto e scostamento
 *  rispetto all'orario di linea GTFS alla fermata selezionata. */
function updateScheduleInfo() {
    const delayEl = document.getElementById('time-delay');
    if (!delayEl) return;
    delayEl.innerHTML = '';
    delayEl.className = 'time-delay';
    delayEl.style.display = 'none';

    const arrival = state.arrivalTime;
    if (!arrival || !arrival.includes(':')) return;

    // Scostamento vs orario programmato della fermata selezionata
    const selectedIds = String(state.currentStopId || '').split('-').filter(Boolean);
    const gtfsStop = (state.stopsGTFS || []).find(s => selectedIds.includes(String(s.stop_id)));
    const schedTime = String(gtfsStop?.arrival_time || gtfsStop?.departure_time || '');
    if (schedTime.includes(':')) {
        const toMin = t => { const [h, m] = t.split(':').map(Number); return (h * 60 + m) % 1440; };
        const delay = ((toMin(arrival) - toMin(schedTime) + 720) % 1440 + 1440) % 1440 - 720;
        delayEl.style.display = '';
        if (delay > 0) {
            delayEl.classList.add('is-late');
            delayEl.innerText = `+${delay} min`;
        } else if (delay < 0) {
            delayEl.classList.add('is-early');
            delayEl.innerText = `−${-delay} min`;
        } else {
            delayEl.classList.add('is-ontime');
            delayEl.innerText = actvT('js.td.onTime','in orario');
        }
    }
}

/** Carica la lista fermate dal GTFS Builder */
async function fetchGTFSStops(tripId) {
    if (!tripId) return null;
    try {
        const response = await fetch(`/api/gtfs-builder?trip_id=${encodeURIComponent(tripId)}`);
        if (!response.ok) throw new Error("Errore API GTFS");
        return await response.json();
    } catch (e) {
        console.error(e);
        const container = document.getElementById('stops-container');
        if (container) container.innerHTML = `<div class="text-center text-danger">${actvT('js.td.routeErr','Errore caricamento percorso')}</div>`;
        return null;
    }
}

/** Timeline realtime della corsa. Sorgente primaria: le stime per fermata
 *  del feed GTFS-RT tripUpdates via backend (lo scraping di
 *  oraritemporeale.actv.it e' protetto da WAF e risponde pagine HTML).
 *  Quando il bus ha gia' superato la fermata interrogata il vecchio feed
 *  non la elenca piu': si ripiega sulla prima fermata GTFS ancora da
 *  servire, dove la corsa e' di nuovo rintracciabile per trip_id. */
async function fetchTripStopsTimeline() {
    let gtfsRt = await fetchGtfsRtTripStops();
    if (gtfsRt === undefined) {
        // Errore di trasporto (risveglio PWA, cambio rete): una seconda
        // possibilita' prima del fallback sul remote murato da Incapsula.
        await new Promise(resolve => setTimeout(resolve, 2000));
        gtfsRt = await fetchGtfsRtTripStops();
    }
    if (gtfsRt?.length) {
        state.rtTimelineSource = 'gtfs-rt';
        return gtfsRt;
    }
    state.rtTimelineSource = 'passages';
    const timeline = await fetchRealTimeInfo(state.currentStopId, state.line, state.today, state.tripContext);
    if (timeline.length || !Array.isArray(state.stopsGTFS)) return timeline;
    const nextId = pickNextRealtimeStopId();
    if (!nextId) return timeline;
    return fetchRealTimeInfo(nextId, state.line, state.today, state.tripContext);
}

/** Stime per fermata dal feed GTFS-RT ufficiale, associate alla corsa dal
 *  backend. Ritorna elementi compatibili con stopsJSON (stop_id + orario
 *  "HH:MM"). Senza entita' corrispondente (corsa terminata o non attiva)
 *  ritorna null e lascia il campo al feed precedente. */
async function fetchGtfsRtTripStops() {
    try {
        const params = new URLSearchParams({ service: 'automobilistico', tripId: state.tripId });
        if (state.currentStopId) params.set('stopId', state.currentStopId);
        const response = await fetch(`/api/realtime/trip-stops?${params.toString()}`, { cache: 'no-store' });
        if (!response.ok) return undefined;
        const data = await response.json();
        state.rtFeedTripId = data.feed_trip_id || null;
        state.rtVehicleId = data.vehicle_id || null;
        if (!data.matched || !Array.isArray(data.stops) || !data.stops.length) return null;
        // undefined = errore di trasporto: fetchTripStopsTimeline riprova una
        // volta. null = corsa non nel feed (conclusa/soppressa): fallback reale.
        const names = Object.fromEntries((state.stopsGTFS || []).map(s => [String(s.stop_id), s.stop_name]));
        return data.stops.map(stop => ({
            stop_id: String(stop.stop_id),
            stop: stop.stop_name || names[String(stop.stop_id)] || '',
            time: stop.time ? new Date(stop.time * 1000).toTimeString().slice(0, 5) : null,
            isRealtime: true
        }));
    } catch (e) {
        console.warn('Trip updates GTFS-RT non disponibili', e);
        return undefined;
    }
}

/** Prima fermata GTFS successiva a quella interrogata con orario ancora da
 *  servire: il suo feed rielenca la corsa anche dopo il passaggio all'origine.
 *  Id formato "123-456" (suffisso di data_url) come atteso da passages. */
function pickNextRealtimeStopId() {
    const stops = state.stopsGTFS;
    if (!Array.isArray(stops) || !stops.length) return null;
    const currentIds = String(state.currentStopId || '').split('-').filter(Boolean);
    const from = stops.findIndex(stop => currentIds.includes(String(stop.stop_id)));
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    const upcoming = stops.slice(from + 1).find(stop => {
        const t = toAbsMinutes(stop.arrival_time || stop.departure_time);
        return t != null && ((t - nowMin + 1440) % 1440) <= 720;
    }) || stops[stops.length - 1];
    return String(upcoming?.data_url || '').replace(/-web-aut$/, '') || null;
}

/** Recupera informazioni real-time per la fermata selezionata */
async function fetchRealTimeInfo(currentStopId, line, today, context = null) {
    try {
        let url = `https://oraritemporeale.actv.it/aut/backend/passages/${currentStopId}-web-aut`;
        const response = await fetch(url, {
            cache: 'no-cache'
        });
        if (!response.ok) throw new Error("Errore RealTime");
        const trips = await response.json();

        // OPTIMIZATION: Filtra solo i trip della linea corrente
        const plausibleTrips = trips.filter(trip => {
            const tripLine = trip.line?.split('_')[0];
            return tripLine === line;
        });
        // Il contesto seleziona un passaggio, ma non prova l'identita GTFS:
        // risolvere sempre prima di associare stime e orari programmati.
        const results = [];
        const assignedTripIds = [];
        // Risoluzione intenzionalmente sequenziale: ogni trip_id assegnato
        // viene escluso dal candidato successivo, quindi due corse ravvicinate
        // non possono collassare sullo stesso viaggio GTFS.
        for (const trip of plausibleTrips) {
            // L'ID del passaggio appartiene al primo punto, gli altri timing
            // point del feed hanno soltanto il nome: non estenderlo a tutti.
            const timingPoints = Array.isArray(trip.timingPoints) ? trip.timingPoints.map((point, index) =>
                index === 0 && trip.stop != null && String(trip.stop).trim()
                    ? { ...point, stop_id: String(trip.stop).trim() } : point) : [];
            const stop = timingPoints[0];
            if (!stop) {
                results.push({ ...trip, calculatedTripId: null });
                continue;
            }

            const tid = await fetchTripId(
                trip.line.split('_')[0],
                trip.destination,
                today,
                stop.time,
                stop.stop,
                trip.lineId,
                trip.stop || currentStopId,
                assignedTripIds
            );
            if (tid) assignedTripIds.push(String(tid));
            results.push({ ...trip, timingPoints, calculatedTripId: tid });
        }
        return selectMatchingTripTimingPoints(results.map(trip => ({ ...trip,
            timingPoints: (trip.timingPoints || []).map(point => ({ ...point, isRealtime: trip.real === true }))
        })), state.tripId, {
            ...context,
            expectedDestination: state.destination
        });

    } catch (e) {
        console.error("fetchRealTimeInfo:", e);
        return [];
    }
}

/** Renderizza la timeline delle fermate */
function renderTimeline() {
    const container = document.getElementById('stops-container');
    if (!container) return;

    const timeline = document.createElement('div');
    timeline.className = 'timeline';

    const selectedStopIdx = state.mergedStops.findIndex(s =>
        String(state.currentStopId || '').split('-').includes(s.stop_id.toString())
    );

    // console.log("Merged: ", state.mergedStops);


    state.mergedStops.forEach((stop, index) => {
        const stopEl = document.createElement('div');
        stopEl.dataset.stopId = stop.stop_id;
        stopEl.dataset.index = index;

        timeline.appendChild(stopEl);
        updateSingleStopInTimeline(stop, selectedStopIdx, stopEl);
    });

    container.innerHTML = '';
    container.appendChild(timeline);

    // Auto-scroll
    if (firstIteration.scroll) {
        setTimeout(() => {
            const current = document.querySelector('.current-stop-item');
            current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 500);
        firstIteration.scroll = false;
    }
}

/** 'stops' su /trip-details, 'map' su /trip-map: le due viste sono slug
 *  distinti; il FAB su fermate porta alla mappa e la freccia della mappa
 *  torna a fermate. Valorizzato a DOMContentLoaded perche' lo script e'
 *  caricato in <head> e document.body ancora non esiste. */
let TRIP_PAGE_VIEW = 'stops';

function syncTripView() {
    if (TRIP_PAGE_VIEW === 'map') {
        openMap();
        return;
    }
    // Compatibilita': i link datati /trip-details?...#map aprono il nuovo slug.
    if (location.hash === '#map') {
        location.replace(`/trip-map${location.search}`);
        return;
    }
    closeMap();
}

async function openMap() {
    const dialog = document.getElementById('trip-map-dialog');
    if (!dialog || !state.tripId) return;
    if (typeof L === 'undefined') {
        errorPopup(actvT('js.td.noMap','Mappa non disponibile. Verifica la connessione e riprova.'));
        return;
    }
    dialog.hidden = false;
    document.body.classList.add('trip-map-open');
    document.querySelectorAll('.header-green, .main-card, .actv-bottom-nav, .trip-fab').forEach(el => el.inert = true);
    updateTripMapHeader();

    if (!tripMap) {
        tripMap = L.map('trip-map', { attributionControl: true }).setView([45.4384, 12.3359], 12);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
            maxZoom: 19
        }).addTo(tripMap);
        // Geometria/fermate e posizione live sono indipendenti: il marker puo
        // apparire subito anche se la shape e ancora in download.
        void loadTripMap();
    }
    startTripMapUserLocation();
    setTimeout(() => tripMap.invalidateSize(), 0);
    void refreshTripVehicle();
    clearInterval(tripMapRefreshTimer);
    tripMapRefreshTimer = setInterval(refreshTripVehicle, TRIP_VEHICLE_REFRESH_INTERVAL);
}

function updateTripMapHeader() {
    const lineBadge = document.getElementById('trip-map-line');
    const direction = document.getElementById('trip-map-direction');
    if (lineBadge) lineBadge.textContent = state.line || '--';
    if (direction) direction.textContent = String(state.destination ?? '').replace(/\\/g, '') || actvT('js.td.trip','Corsa ACTV');
}

function closeMap() {
    if (TRIP_PAGE_VIEW === 'map') return;
    const dialog = document.getElementById('trip-map-dialog');
    if (dialog) dialog.hidden = true;
    document.body.classList.remove('trip-map-open');
    document.querySelectorAll('.header-green, .main-card, .actv-bottom-nav, .trip-fab').forEach(el => el.inert = false);
    clearInterval(tripMapRefreshTimer);
    tripMapRefreshTimer = null;
    // Con l'avviso di prossimita' attivo il watch GPS resta acceso anche a
    // mappa chiusa: la distanza viene rilevata contro la posizione reale.
    if (!getTripAlertDistanceM() && tripMapGeoWatchId !== null && navigator.geolocation?.clearWatch) {
        navigator.geolocation.clearWatch(tripMapGeoWatchId);
        tripMapGeoWatchId = null;
    }
}

document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || TRIP_PAGE_VIEW !== 'map') return;
    if (document.getElementById('trip-map-dialog')?.hidden) return;
    location.href = `/trip-details${location.search}`;
});

function mapStopTime(stop) {
    return String(stop.arrival_time || stop.departure_time || '').substring(0, 5) || '--:--';
}

function escapeMapHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[char]));
}

function mapStopId(stop) {
    return String(stop?.stop_id ?? stop?.id ?? '');
}

function normalizeMapColor(value) {
    let color = String(value ?? '').trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(color)) color = color.split('').map(char => char + char).join('');
    return /^[0-9a-f]{6}$/i.test(color) ? `#${color.toUpperCase()}` : null;
}

function getContrastTextColor(background) {
    const color = normalizeMapColor(background);
    if (!color) return '#fff';
    const channels = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16) / 255);
    const linear = channels.map(channel => channel <= 0.03928
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4);
    const luminance = (0.2126 * linear[0]) + (0.7152 * linear[1]) + (0.0722 * linear[2]);
    return luminance > 0.179 ? '#111827' : '#fff';
}

function findMergedMapStop(stop) {
    const index = tripMapStops.indexOf(stop);
    if (index >= 0 && mapStopId(state.mergedStops[index]) === mapStopId(stop)) return state.mergedStops[index];
    const matches = state.mergedStops.filter(item => mapStopId(item) === mapStopId(stop));
    return matches.length === 1 ? matches[0] : null;
}

function mapStopPassageLabel(stop) {
    const merged = findMergedMapStop(stop);
    const time = String(merged?.arrival_time || merged?.departure_time || stop?.arrival_time || stop?.departure_time || '');
    if (time === 'departure') return actvT('js.td.busDeparting','Il bus è in partenza');
    if (!time.includes(':')) return actvT('js.td.noTime','Orario non disponibile');
    const remaining = formatMinutesRemaining(time);
    if (isVisitedMapStop(stop)) return actvT('js.td.passedGps','Fermata superata secondo la posizione GPS');
    return `${merged?.hasRealTime ? actvT('js.td.rtEst','Stima realtime') : actvT('js.live.schedTime','Orario previsto')}: ${time.substring(0, 5)} · ${remaining}`;
}

function createMapStopPopup(stop, index) {
    const name = stop?.name || stop?.stop_name || 'Fermata';
    return `<strong>${index + 1}. ${escapeMapHtml(name)}</strong><br><span>${escapeMapHtml(mapStopPassageLabel(stop))}</span>`;
}

function isSelectedMapStop(stop) {
    return tripMapSelectedStopId !== null && mapStopId(stop) === String(tripMapSelectedStopId);
}

function isVisitedMapStop(stop) {
    if (!tripMapProgress || !tripMapGeometry.length) return false;
    const index = tripMapStops.indexOf(stop);
    const stopIndex = index >= 0 ? index : state.stopsGTFS.indexOf(stop);
    const position = tripMapStopProgress[stopIndex];
    if (!position) return false;
    return position.index + position.ratio < tripMapProgress.index + tripMapProgress.ratio - 0.01;
}

function mapStopBearing(stops, index) {
    const current = stops[index];
    const currentLat = Number(current?.lat ?? current?.stop_lat);
    const currentLng = Number(current?.lng ?? current?.stop_lon);
    if (!Number.isFinite(currentLat) || !Number.isFinite(currentLng)) return 0;

    let target = null;
    let forward = true;
    for (let next = index + 1; next < stops.length; next++) {
        const lat = Number(stops[next]?.lat ?? stops[next]?.stop_lat);
        const lng = Number(stops[next]?.lng ?? stops[next]?.stop_lon);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
            target = [lat, lng];
            break;
        }
    }
    if (!target) {
        forward = false;
        for (let previous = index - 1; previous >= 0; previous--) {
            const lat = Number(stops[previous]?.lat ?? stops[previous]?.stop_lat);
            const lng = Number(stops[previous]?.lng ?? stops[previous]?.stop_lon);
            if (Number.isFinite(lat) && Number.isFinite(lng)) {
                target = [lat, lng];
                break;
            }
        }
    }
    if (!target) return 0;

    const from = forward ? [currentLat, currentLng] : target;
    const to = forward ? target : [currentLat, currentLng];
    const latitude1 = from[0] * Math.PI / 180;
    const latitude2 = to[0] * Math.PI / 180;
    const deltaLongitude = (to[1] - from[1]) * Math.PI / 180;
    const bearing = Math.atan2(
        Math.sin(deltaLongitude) * Math.cos(latitude2),
        Math.cos(latitude1) * Math.sin(latitude2)
            - Math.sin(latitude1) * Math.cos(latitude2) * Math.cos(deltaLongitude)
    ) * 180 / Math.PI;
    return (bearing + 360) % 360;
}

function getMapStopArrowRotation(bearing) {
    const normalizedBearing = Number(bearing);
    return Number.isFinite(normalizedBearing) ? normalizedBearing - 90 : -90;
}

function isMapTerminalStop(stops, index) {
    return stops.length > 0 && (index === 0 || index === stops.length - 1);
}

function createMapStopIcon(selected, bearing, visited = false, terminal = false) {
    const className = `${selected ? ' trip-map-stop-icon-selected' : ''}${visited ? ' trip-map-stop-icon-visited' : ''}${terminal ? ' trip-map-stop-icon-terminal' : ''}`;
    const color = visited ? '#8b949e' : (selected ? '#075bbb' : '#087f5b');
    const symbol = terminal
        ? '<circle cx="12" cy="12" r="4"/>'
        : `<path d="M8 5l7 7-7 7" style="transform:rotate(${getMapStopArrowRotation(bearing)}deg);transform-origin:12px 12px"/>`;
    return L.divIcon({
        className: 'trip-map-stop-icon',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
        html: `<span class="trip-map-stop-badge${className}" style="--stop-color:${color}"><svg viewBox="0 0 24 24" aria-hidden="true">${symbol}</svg></span>`
    });
}

function updateMapStopMarkers() {
    tripMapStopMarkers.forEach((marker, index) => {
        const stop = tripMapStops[index];
        if (!stop) return;
        marker.setIcon(createMapStopIcon(
            isSelectedMapStop(stop),
            mapStopBearing(tripMapStops, index),
            isVisitedMapStop(stop),
            isMapTerminalStop(tripMapStops, index)
        ));
    });
}

function scrollMapToNextStopOnce(stops) {
    if (tripMapNextStopScrolled || !tripMapProgress) return;
    const list = document.getElementById('trip-map-stops-list');
    if (!list) return;
    const nextIndex = stops.findIndex(stop => !isVisitedMapStop(stop));
    if (nextIndex < 0) return;
    const next = list.querySelector(`[data-stop-index="${nextIndex}"]`);
    if (!next) return;

    tripMapNextStopScrolled = true;
    const targetScrollTop = next.offsetTop - (list.clientHeight - next.offsetHeight) / 2;
    const scrollTop = Math.max(0, targetScrollTop);
    if (typeof list.scrollTo === 'function') list.scrollTo({ top: scrollTop, behavior: 'smooth' });
    else list.scrollTop = scrollTop;
}

function renderMapStops(stops) {
    const list = document.getElementById('trip-map-stops-list');
    if (!list) return;
    const countEl = document.getElementById('trip-map-stops-count');
    const selectedIds = String(state.currentStopId || '').split('-');
    const visitedCount = stops.filter(isVisitedMapStop).length;
    if (countEl) countEl.textContent = `${tripMapProgress ? visitedCount : '–'}/${stops.length}`;
    const legend = document.querySelector('.trip-map-stops-legend');
    if (legend) legend.innerHTML = tripMapProgress
        ? '<span class="trip-map-legend-dot visited"></span> Già passata <span class="trip-map-legend-dot upcoming"></span> Da raggiungere'
        : '<span class="trip-map-legend-dot upcoming"></span> Stato fermate non verificato';
    list.innerHTML = stops.map((stop, index) => {
        const id = String(stop.stop_id || stop.id || '');
        const visited = isVisitedMapStop(stop);
        const current = !visited && (selectedIds.includes(id) || isSelectedMapStop(stop)) ? ' current' : '';
        const nextVisited = stops[index + 1] ? isVisitedMapStop(stops[index + 1]) : false;
        const passedSegment = visited && nextVisited ? ' passed-segment' : '';
        const visitedClass = visited ? ' visited' : '';
        const terminal = isMapTerminalStop(stops, index) ? ' terminal' : '';
        const name = escapeMapHtml(stop.name || stop.stop_name || '');
        const status = !tripMapProgress ? actvT('js.live.noPos','Posizione non disponibile') : visited ? actvT('tripDetails.passed','Già passata') : actvT('tripDetails.upcoming','Da raggiungere');

        const merged = findMergedMapStop(stop);
        const rawTime = String(merged?.arrival_time || merged?.departure_time
            || stop?.arrival_time || stop?.departure_time || '');
        const scheduledRaw = String(merged?.scheduled_arrival || stop?.arrival_time || stop?.departure_time || '');
        const schedTime = scheduledRaw.includes(':') ? scheduledRaw.substring(0, 5) : '';
        const remaining = rawTime.includes(':') ? formatMinutesRemaining(rawTime) : (/^\d+['’]$/.test(rawTime) ? rawTime.replace(/['’]/, ' min') : null);

        let etaClass = 'scheduled', etaMain = '--:--', etaSub = 'n.d.';
        if (visited) {
            etaClass = 'done';
            etaMain = '✓';
            etaSub = stop.rtPassedAt ? new Date(stop.rtPassedAt).toTimeString().slice(0, 5) : 'passata';
        } else if (rawTime === 'departure') {
            etaClass = 'live';
            etaMain = 'ora';
            etaSub = actvT('js.td.departingLow','in partenza');
        } else if (remaining?.startsWith(actvT('js.td.elapsed','Orario trascorso'))) {
            etaMain = merged?.hasRealTime ? 'Stima trascorsa' : actvT('js.td.elapsed','Orario trascorso');
            etaSub = `prev. ${schedTime}`;
        } else if (merged?.hasRealTime && remaining) {
            etaClass = 'live';
            etaMain = remaining;
            etaSub = 'live';
        } else if (remaining && schedTime) {
            etaMain = remaining;
            etaSub = `prev. ${schedTime}`;
        } else if (schedTime) {
            etaMain = schedTime;
            etaSub = 'previsto';
        }
        const meta = `${index + 1}ª fermata${schedTime ? ` · ${schedTime}` : ''}`;

        return `<div class="trip-map-stop${current}${visitedClass}${passedSegment}${terminal}" data-stop-index="${index}" role="button" tabindex="0" aria-label="${escapeMapHtml(name)} · ${status}">` +
            `<span class="trip-map-stop-marker"></span>` +
            `<span class="trip-map-stop-info"><span class="trip-map-stop-name">${name}</span><span class="trip-map-stop-meta">${escapeMapHtml(meta)}</span></span>` +
            `<span class="trip-map-stop-eta ${etaClass}"><strong>${etaMain}</strong><small>${escapeMapHtml(etaSub)}</small></span>` +
            `</div>`;
    }).join('');

    list.querySelectorAll('.trip-map-stop').forEach(item => {
        const index = Number(item.dataset.stopIndex);
        const marker = tripMapStopMarkers.get(index);
        if (!marker) return;
        const open = () => marker.openPopup();
        item.addEventListener('click', open);
        item.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                open();
            }
        });
    });
    scrollMapToNextStopOnce(stops);
}

/** Scarica (una sola volta) la shape refined della corsa e proietta le
 *  fermate su di essa. Serve sia alla mappa sia al calcolo delle distanze
 *  bus-fermata nella timeline. In caso di errore la promise viene azzerata
 *  cosi' il tentativo successivo riprova il fetch. */
function ensureTripGeometry() {
    if (tripMapGeometryPromise) return tripMapGeometryPromise;
    tripMapGeometryPromise = (async () => {
        // Prima chiediamo la geometria DB: per una corsa filtrata contiene la
        // shape_refined snapped alla strada. La cache JSON resta il fallback
        // per installazioni senza DB o durante un aggiornamento.
        const params = new URLSearchParams({ tripId: state.tripId, service: state.service || 'automobilistico' });
        let response = await fetch(`/api/lines-shapes?${params.toString()}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        let shapes = await response.json();
        if (!Array.isArray(shapes) || !shapes.length) {
            params.set('cache', '1');
            response = await fetch(`/api/lines-shapes?${params.toString()}`, { cache: 'no-store' });
            shapes = response.ok ? await response.json() : [];
        }
        tripMapShape = Array.isArray(shapes) ? shapes.find(item => String(item.trip_id) === String(state.tripId)) : null;
        if (!tripMapShape) throw new Error(actvT('js.td.noRoute','Percorso non disponibile'));
        const geometry = Array.isArray(tripMapShape.shape) && tripMapShape.shape.length > 1 ? tripMapShape.shape : tripMapShape.path;
        const points = (geometry || []).map(point => [Number(point.lat), Number(point.lng)]).filter(point => point.every(Number.isFinite));
        if (points.length < 2) throw new Error(actvT('js.td.noTrack','Traccia non disponibile'));
        tripMapGeometry = (globalThis.ACTVVehicleMotion?.cleanRoute?.(points) || points).map(point => Array.isArray(point) ? point : [point.lat, point.lng]);
        const stops = Array.isArray(tripMapShape.path) ? tripMapShape.path : state.stopsGTFS;
        tripMapStops = stops || [];
        tripMapStopProgress = projectOrderedMapStops(tripMapStops, tripMapGeometry);
        return tripMapGeometry;
    })();
    tripMapGeometryPromise.catch(() => { tripMapGeometryPromise = null; });
    return tripMapGeometryPromise;
}

async function loadTripMap() {
    const status = document.getElementById('trip-map-status');
    try {
        await ensureTripGeometry();
        const lineBadge = document.getElementById('trip-map-line');
        if (lineBadge) {
            const routeColor = normalizeMapColor(tripMapShape.route_color);
            lineBadge.style.backgroundColor = routeColor || '';
            lineBadge.style.color = getContrastTextColor(routeColor);
            lineBadge.style.borderColor = getContrastTextColor(routeColor);
        }
        tripMapRemainingRoute = L.polyline(tripMapGeometry, { color: '#087f5b', weight: 7, opacity: 0.9 }).addTo(tripMap);
        tripMapCompletedRoute = null;
        tripMap.fitBounds(tripMapRemainingRoute.getBounds(), {
            paddingTopLeft: [30, 30],
            paddingBottomRight: [30, 30]
        });
        const stops = tripMapStops;
        tripMapProgress = null;
        tripMapNextStopScrolled = false;
        const selectedStop = state.stopsGTFS.find(stop =>
            String(state.currentStopId || '').split('-').includes(String(stop.stop_id))
        );
        tripMapSelectedStopId = selectedStop?.stop_id ?? null;
        tripMapStopMarkers.clear();
        (stops || []).forEach((stop, index) => {
            const lat = Number(stop.lat ?? stop.stop_lat), lng = Number(stop.lng ?? stop.stop_lon);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
            const selected = isSelectedMapStop(stop);
            const marker = L.marker([lat, lng], {
                icon: createMapStopIcon(selected, mapStopBearing(stops, index), false, isMapTerminalStop(stops, index)),
                zIndexOffset: selected ? 500 : 100
            }).addTo(tripMap).bindPopup(createMapStopPopup(stop, index));
            marker.on('click', () => marker.setPopupContent(createMapStopPopup(stop, index)));
            tripMapStopMarkers.set(index, marker);
        });
        renderMapStops(stops || []);
        if (tripMapVehiclePosition) updateTripMapProgress(tripMapVehiclePosition);
        else if (tripMapAllVehicles.length) updateNearbyVehicleMarkers(tripMapAllVehicles, true);
        if (status && !tripMapVehiclePosition) status.textContent = actvT('js.td.searchVeh','Ricerca posizione del mezzo...');
    } catch (error) {
        if (status) status.textContent = error.message;
    }
}

/**
 * Seleziona i passaggi realtime solo quando l'identificazione GTFS è esatta.
 *
 * Il vecchio fallback restituiva results[0] quando nessun ID coincideva. In
 * questo modo una corsa plausibile, ma diversa, veniva fusa con il GTFS della
 * corsa richiesta e produceva fermate "senza GTFS". Un dato realtime assente è
 * preferibile a una timeline attribuita alla corsa sbagliata.
 */
/** Chiave (release, sequenza) del trip_id: i feed RT usano prefissi diversi
 *  dal GTFS statico (AUT_LL_800_* vs AUT_ACTV_800_*). Il numero finale da solo
 *  non identifica la corsa: a ogni release del feed viene riassegnato. */
function tripIdSuffix(tripId) {
    const m = String(tripId ?? '').match(/_(\d+_\d+)$/);
    return m ? m[1] : null;
}

/** Le timingPoints realtime devono formare una sottosequenza (in ordine)
 *  delle fermate GTFS della corsa visualizzata. Se la variante di percorso è
 *  diversa (es. linea 6 con più varianti), i minuti risulterebbero sparsi e
 *  alcune fermate risulterebbero erroneamente "passate": meglio rifiutare.
 *  Ritorna il rapporto di match (1 = perfetto/non valutabile). */
function timingPointsFitRatio(timingPoints) {
    const gtfsNames = (state.stopsGTFS || []).map(s => normalizeStopName(s.stop_name));
    if (!gtfsNames.length || !Array.isArray(timingPoints) || !timingPoints.length) return 1;
    let cursor = 0, matched = 0, anyOverlap = 0;
    timingPoints.forEach(point => {
        const name = normalizeStopName(point.stop);
        if (!name) return;
        if (gtfsNames.includes(name)) anyOverlap++;
        for (let i = cursor; i < gtfsNames.length; i++) {
            if (gtfsNames[i] === name) { cursor = i + 1; matched++; return; }
        }
    });
    // Nessun nome in comune: la lista GTFS non e' confrontabile (es. dati di
    // test o corsa diversa) — non si puo' validare, si lascia passare.
    if (anyOverlap === 0) return 1;
    return matched / timingPoints.length;
}

function timingPointsFitGtfs(timingPoints, minRatio = 0.6) {
    return timingPointsFitRatio(timingPoints) >= minRatio;
}

function selectMatchingTripTimingPoints(results, requestedTripId, context = null) {
    const requested = String(requestedTripId ?? '');
    const exact = results.find(trip => String(trip.calculatedTripId ?? '') === requested);
    // Match esatto di trip_id: e' la corsa richiesta, il feed realtime puo'
    // legittimamente differire dal GTFS (fermate saltate, deviazioni). Il
    // fit-check serve solo a scartare candidati euristici sbagliati.
    if (exact) {
        return Array.isArray(exact.timingPoints) ? exact.timingPoints : [];
    }

    // Fallback per chiave release+sequenza: AUT_LL_800_29893 -> AUT_ACTV_800_29893.
    // Il candidato deve comunque aderire alle fermate GTFS della corsa.
    const requestedSuffix = tripIdSuffix(requestedTripId);
    if (requestedSuffix) {
        const bySuffix = results.filter(trip =>
            tripIdSuffix(trip.calculatedTripId) === requestedSuffix
            && timingPointsFitGtfs(trip.timingPoints));
        if (bySuffix.length === 1) {
            return Array.isArray(bySuffix[0].timingPoints) ? bySuffix[0].timingPoints : [];
        }
    }

    const contextStop = normalizeStopName(context?.stop);
    const contextTime = String(context?.time ?? '').slice(0, 5);
    const expectedDestination = normalizeStopName(context?.expectedDestination);
    // Orario di contesto programmato (card schedulata): non confrontabile con
    // le stime RT — una corsa in ritardo puo' coincidere per puro caso con lo
    // schedulato della successiva. Solo il match per identita' e' affidabile.
    const contextIsScheduled = context?.realtime === false;
    if (contextStop && contextTime && !contextIsScheduled) {
        // Il campo destination del realtime ACTV (es. "27 OTTOBRE") non
        // coincide col headsign GTFS (es. "Cavergnago Taliercio"): non si può
        // filtrare per uguaglianza. Si filtra su fermata+orario e si usa la
        // destinazione solo per ordinare i candidati.
        const toMin = t => {
            const [h, m] = String(t ?? '').slice(0, 5).split(':').map(Number);
            return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
        };
        const contextMin = toMin(contextTime);
        // Match per fermata: l'orario RT del contesto e' una stima che si
        // aggiorna tra il click e il reload (e puo' includere il ritardo):
        // tolleranza ±10 min, vince il piu' vicino se univoco.
        const CONTEXT_TOLERANCE_MIN = 10;
        const contextMatches = [];
        results.forEach(trip => {
            // Un ID risolto diverso non puo essere scavalcato dal contesto.
            if (trip.calculatedTripId) return;
            if (!timingPointsFitGtfs(trip.timingPoints)) return;
            if (!Array.isArray(trip.timingPoints)) return;
            let bestDiff = null;
            trip.timingPoints.forEach(point => {
                if (normalizeStopName(point.stop) !== contextStop) return;
                const diff = toMin(point.time) != null && contextMin != null
                    ? Math.abs(toMin(point.time) - contextMin) : (contextMin == null ? 0 : null);
                if (diff !== null && diff <= CONTEXT_TOLERANCE_MIN
                    && (bestDiff === null || diff < bestDiff)) bestDiff = diff;
            });
            if (bestDiff !== null) contextMatches.push({ trip, diff: bestDiff });
        });
        contextMatches.sort((a, b) => a.diff - b.diff);
        if (contextMatches.length === 1
            || (contextMatches.length > 1 && contextMatches[0].diff < contextMatches[1].diff)) {
            const best = contextMatches[0].trip;
            console.info('Realtime trip selected from original context', {
                requestedTripId,
                matchedDestination: best.destination,
                contextStop: context.stop,
                contextTime: context.time,
                timeDiffMin: contextMatches[0].diff
            });
            return best.timingPoints;
        }
        // Piu' candidati a pari distanza: sicuro solo se condividono la stessa
        // sequenza fermata+orario (stessa corsa riportata due volte dal feed).
        // In caso contrario il dato realtime resta assente piuttosto che
        // attribuito alla corsa sbagliata.
        if (contextMatches.length > 1) {
            const signature = entry => entry.trip.timingPoints
                .map(point => normalizeStopName(point.stop) + '@' + String(point.time ?? '').slice(0, 5))
                .join('|');
            const first = signature(contextMatches[0]);
            if (contextMatches.every(entry => signature(entry) === first)) {
                console.info('Realtime trip selected among identical candidates', {
                    requestedTripId,
                    contextStop: context.stop,
                    contextTime: context.time
                });
                return contextMatches[0].trip.timingPoints;
            }
        }
    }

    console.warn('No matching trip found for tripId', {
        requestedTripId,
        context,
        candidates: results.map(trip => {
            const tps = Array.isArray(trip.timingPoints) ? trip.timingPoints : [];
            let bestContextDiff = null;
            if (contextStop) {
                tps.forEach(point => {
                    if (normalizeStopName(point.stop) !== contextStop) return;
                    const pm = toMinutesLocal(point.time);
                    const diff = pm != null && toMinutesLocal(contextTime) != null
                        ? Math.abs(pm - toMinutesLocal(contextTime)) : null;
                    if (diff !== null && (bestContextDiff === null || diff < bestContextDiff)) {
                        bestContextDiff = diff;
                    }
                });
            }
            return {
                tripId: trip.calculatedTripId ?? null,
                line: trip.line ?? null,
                destination: trip.destination ?? null,
                timingPoints: tps.length,
                lastStop: tps.length ? tps[tps.length - 1].stop : null,
                gtfsFitRatio: Math.round(timingPointsFitRatio(tps) * 100) / 100,
                contextStopDiffMin: bestContextDiff
            };
        })
    });
    return [];
}

function tripVehicleKey(vehicle) {
    const id = vehicle?.vehicle_id || vehicle?.entity_id || vehicle?.trip_id || vehicle?.trip_id_rt;
    return id == null ? null : String(id);
}

function vehicleHasLivePosition(vehicle, now = Date.now() / 1000) {
    return vehicle.vehicle_position?.lat != null && vehicle.vehicle_position?.lon != null
        && Number.isFinite(Number(vehicle.vehicle_position.lat)) && Number.isFinite(Number(vehicle.vehicle_position.lon))
        && Math.abs(Number(vehicle.vehicle_position.lat)) <= 90 && Math.abs(Number(vehicle.vehicle_position.lon)) <= 180
        && (vehicle.position_timestamp == null
            || (now - vehicle.position_timestamp <= 120 && vehicle.position_timestamp <= now + 60));
}

function selectTripVehicle(vehicles, tripId, now = Date.now() / 1000) {
    const matches = vehicles.filter(vehicle => (String(vehicle.trip_id || '') === String(tripId)
        || String(vehicle.trip_id_rt || '') === String(tripId))
        && vehicleHasLivePosition(vehicle, now) && !vehicle.route_guess);
    return matches.length === 1 ? matches[0] : null;
}

function clearTripVehicle() {
    if (tripMapVehicleMarker) {
        tripVehicleMotion.cancel(tripMapVehicleMarker);
        tripMap?.removeLayer(tripMapVehicleMarker);
    }
    tripMapVehicleMarker = null;
    tripMapNearbyMarkers.forEach(marker => { tripVehicleMotion.cancel(marker); tripMap?.removeLayer(marker); });
    tripMapNearbyMarkers.clear();
    tripMapVehiclePosition = null;
    tripMapVehicleKey = null;
    tripMapVehicleSequence = null;
    tripMapVehicleGuessed = false;
    tripMapVehicleObservedAt = null;
    tripMapAllVehicles = [];
    tripMapProgress = null;
    if (tripMapCompletedRoute) tripMap?.removeLayer(tripMapCompletedRoute);
    tripMapCompletedRoute = null;
    tripMapRemainingRoute?.setLatLngs(tripMapGeometry);
    updateMapStopMarkers();
    if (tripMapStops.length) renderMapStops(tripMapStops);
    renderTimeline();
}

function projectOrderedMapStops(stops, geometry) {
    let minimum = 0;
    const previousOccurrences = new Map();
    return stops.map(stop => {
        const lat = Number(stop.lat ?? stop.stop_lat), lng = Number(stop.lng ?? stop.stop_lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        const key = `${lat},${lng}`;
        const previous = previousOccurrences.get(key);
        const floor = previous == null ? minimum : Math.max(minimum, previous + 0.01);
        let best = null;
        geometry.slice(0, -1).forEach((start, index) => {
            const candidate = projectMapPointToSegment([lat, lng], start, geometry[index + 1]);
            const along = index + candidate.ratio;
            if (along < floor) return;
            if (!best || candidate.distanceSquared < best.distanceSquared) best = { ...candidate, index };
        });
        if (best && best.distanceSquared <= 250 ** 2) {
            minimum = best.index + best.ratio;
            previousOccurrences.set(key, minimum);
            return best;
        }
        return null;
    });
}

function vehicleMarkerIcon() {
    if (state.service === 'navigation') {
        return '<svg viewBox="0 0 24 24" class="transit-boat" aria-hidden="true"><path d="M5 12V6h14v6M9 6V3h6v3M2 14l10-4 10 4-3 5M2 14l3 5M2 21q2-2 5 0t5 0 5 0"/></svg>';
    }
    return '<span class="transit-bus" aria-hidden="true"></span>';
}

function projectMapPointToSegment(point, start, end) {
    const scaleX = 111320 * Math.cos((point[0] * Math.PI) / 180);
    const scaleY = 111320;
    const ax = start[1] * scaleX, ay = start[0] * scaleY;
    const bx = end[1] * scaleX, by = end[0] * scaleY;
    const px = point[1] * scaleX, py = point[0] * scaleY;
    const dx = bx - ax, dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const ratio = lengthSquared ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared)) : 0;
    const projected = [start[0] + (end[0] - start[0]) * ratio, start[1] + (end[1] - start[1]) * ratio];
    return {
        ratio,
        point: projected,
        distanceSquared: ((projected[0] - point[0]) * scaleY) ** 2 + ((projected[1] - point[1]) * scaleX) ** 2
    };
}

/** Proiezione del punto sul segmento di tratta piu' vicino: indice, ratio e
 *  distanza^2. Null se la geometria non e' caricata. */
function progressOnTripTrack(point) {
    if (tripMapGeometry.length < 2) return null;
    let best = null;
    for (let index = 0; index < tripMapGeometry.length - 1; index++) {
        const candidate = projectMapPointToSegment(point, tripMapGeometry[index], tripMapGeometry[index + 1]);
        if (!best || candidate.distanceSquared < best.distanceSquared) best = { ...candidate, index };
    }
    return best;
}

/** Distanza in metri tra un punto e la tratta della corsa. Infinity se la
 *  geometria non e' caricata. */
function distanceToTripTrackMeters(point) {
    const progress = progressOnTripTrack(point);
    return progress ? Math.sqrt(progress.distanceSquared) : Infinity;
}

function stripLineVariantSuffix(name) {
    return String(name ?? '').replace(/_(?:UN|EN|US|UM|UL|ES)$/i, '').trim();
}

/** Orario previsto nel punto di avanzamento sulla tratta: interpola i tempi
 *  delle due fermate che racchiudono la posizione (minuti del giorno). */
function scheduledTimeAtTrackProgress(progress) {
    if (!progress) return null;
    const along = progress.index + progress.ratio;
    const gtfsTimeById = new Map();
    (state.stopsGTFS || []).forEach(stop => {
        const t = toAbsMinutes(stop.arrival_time || stop.departure_time);
        if (t != null) gtfsTimeById.set(mapStopId(stop), t);
    });
    let prev = null, next = null;
    tripMapStops.forEach((stop, index) => {
        const p = tripMapStopProgress[index];
        if (!p) return;
        const t = toAbsMinutes(stop.arrival_time || stop.departure_time) ?? gtfsTimeById.get(mapStopId(stop));
        if (t == null) return;
        const s = p.index + p.ratio;
        if (s <= along && (!prev || s > prev.s)) prev = { s, t };
        if (s >= along && (!next || s < next.s)) next = { s, t };
    });
    if (prev && next) {
        let span = next.t - prev.t;
        if (span < 0) span += 1440;
        const ratio = (along - prev.s) / (next.s - prev.s || 1e-9);
        return (prev.t + span * Math.min(1, Math.max(0, ratio))) % 1440;
    }
    return prev?.t ?? next?.t ?? null;
}

/** Tra i candidati della stessa linea sceglie il piu' probabile: con piu' di
 *  un mezzo vince chi occupa la posizione che meglio corrisponde all'orario
 *  previsto in quel punto della tratta. */
function pickLikelyTripVehicle(sameLine) {
    if (!sameLine?.length) return null;
    if (sameLine.length === 1) return sameLine[0];
    const now = new Date();
    const nowMin = (now.getHours() * 60 + now.getMinutes()) % 1440;
    const scored = sameLine.map(vehicle => {
        const progress = progressOnTripTrack([Number(vehicle.vehicle_position.lat), Number(vehicle.vehicle_position.lon)]);
        const scheduled = scheduledTimeAtTrackProgress(progress);
        let diff = scheduled == null ? null : Math.abs(scheduled - nowMin);
        if (diff != null && diff > 720) diff = 1440 - diff;
        return { vehicle, diff };
    }).filter(entry => entry.diff != null).sort((a, b) => a.diff - b.diff);
    return scored[0]?.vehicle ?? sameLine[0];
}

function findMapProgress(position, minimum = 0, maximum = Infinity) {
    if (!tripMapGeometry.length || !position) return null;
    const point = [Number(position.lat), Number(position.lng)];
    if (!point.every(Number.isFinite)) return null;
    let best = null;
    const candidates = [];
    for (let index = 0; index < tripMapGeometry.length - 1; index++) {
        const candidate = projectMapPointToSegment(point, tripMapGeometry[index], tripMapGeometry[index + 1]);
        const along = index + candidate.ratio;
        if (along < minimum || along > maximum) continue;
        candidates.push({ ...candidate, index });
        if (!best || candidate.distanceSquared < best.distanceSquared) best = { ...candidate, index };
    }
    // Senza vincolo di sequenza il GPS puo' proiettarsi su due segmenti
    // diversi della tratta (andata/ritorno sulla stessa strada): sul match
    // esatto non si inventa il progresso; sul mezzo stimato si sceglie il
    // candidato il cui orario previsto in quel punto e' piu' vicino a now.
    if (best && maximum === Infinity && !tripMapVehicleGuessed && candidates.some(candidate =>
        Math.abs(candidate.index + candidate.ratio - best.index - best.ratio) > 2
        && candidate.distanceSquared <= best.distanceSquared + 15 ** 2)) return null;
    if (best && maximum === Infinity && tripMapVehicleGuessed) {
        const rivals = candidates.filter(candidate =>
            Math.abs(candidate.index + candidate.ratio - best.index - best.ratio) > 2
            && candidate.distanceSquared <= best.distanceSquared + 15 ** 2);
        if (rivals.length) {
            const now = new Date();
            const nowMin = (now.getHours() * 60 + now.getMinutes()) % 1440;
            best = [best, ...rivals].reduce((a, b) => {
                const ta = scheduledTimeAtTrackProgress(a);
                const tb = scheduledTimeAtTrackProgress(b);
                const da = ta == null ? Infinity : Math.min(Math.abs(ta - nowMin), 1440 - Math.abs(ta - nowMin));
                const db = tb == null ? Infinity : Math.min(Math.abs(tb - nowMin), 1440 - Math.abs(tb - nowMin));
                return da <= db ? a : b;
            });
        }
    }
    return best;
}

function formatDistanceMeters(meters) {
    if (!Number.isFinite(meters)) return '';
    if (meters < 950) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
    return `${(meters / 1000).toFixed(1).replace('.', ',')} km`;
}

/** Il progresso GPS e' aggiornato anche a mappa chiusa: la timeline lo usa
 *  per segnare le fermate superate e mostrare la distanza residua del bus. */
function updateTripMapProgress(position) {
    const sequenceIndex = tripMapVehicleSequence == null ? -1 : state.stopsGTFS.findIndex(stop => Number(stop.stop_sequence) === Number(tripMapVehicleSequence));
    const gtfsStop = sequenceIndex >= 0 ? state.stopsGTFS[sequenceIndex] : null;
    // Le progress sono indicizzate su tripMapStops, che puo' differire da
    // stopsGTFS (gtfs-builder deduplica le fermate consecutive uguali):
    // la fermata va riallineata per stop_id, scegliendo l'occorrenza piu'
    // vicina posizionalmente (sugli anelli lo stesso stop_id ricorre).
    let mapIndex = -1;
    if (gtfsStop) {
        const targetId = mapStopId(gtfsStop);
        let bestDist = Infinity;
        tripMapStops.forEach((stop, index) => {
            if (mapStopId(stop) !== targetId) return;
            const dist = Math.abs(index - sequenceIndex);
            if (dist < bestDist) { bestDist = dist; mapIndex = index; }
        });
    }
    const lower = mapIndex > 0 ? tripMapStopProgress[mapIndex - 1] : null;
    const upper = mapIndex >= 0 ? tripMapStopProgress[mapIndex] : null;
    const progress = findMapProgress(position, lower ? lower.index + lower.ratio : 0,
        upper ? upper.index + upper.ratio : Infinity);
    if (!progress || progress.distanceSquared > 250 ** 2) {
        tripMapProgress = null;
        if (tripMapCompletedRoute && tripMap) tripMap.removeLayer(tripMapCompletedRoute);
        tripMapCompletedRoute = null;
        if (tripMap) tripMapRemainingRoute?.setLatLngs(tripMapGeometry);
        updateMapStopMarkers();
        renderMapStops(tripMapStops);
        renderTimeline();
        return;
    }
    // Le fermate appena sorpassate registrano l'istante osservato: il feed
    // tripUpdates non conserva le fermate servite, e' l'unico modo di
    // mostrare l'orario effettivo di passaggio invece di quello di linea.
    markStopsPassedSince(tripMapProgress, progress);
    tripMapProgress = { index: progress.index, ratio: progress.ratio };
    const passed = tripMapGeometry.slice(0, progress.index + 1);
    passed.push(progress.point);
    const remaining = [progress.point, ...tripMapGeometry.slice(progress.index + 1)];

    if (tripMap) {
        if (tripMapCompletedRoute) tripMapCompletedRoute.setLatLngs(passed);
        else tripMapCompletedRoute = L.polyline(passed, { color: '#8b949e', weight: 7, opacity: 0.95 }).addTo(tripMap);
        if (tripMapRemainingRoute) tripMapRemainingRoute.setLatLngs(remaining);
    }
    updateMapStopMarkers();
    renderMapStops(tripMapStops);
    renderTimeline();
}

/** Annota sulle fermate GTFS il timestamp in cui il mezzo le ha superate,
 *  confrontando il progresso precedente col nuovo. Al primo campione
 *  (prevProgress null) non si marca: non si sa quando sono passate. */
function markStopsPassedSince(prevProgress, progress) {
    if (!prevProgress || !tripMapStopProgress.length) return;
    const before = prevProgress.index + prevProgress.ratio;
    const now = prevProgress.index === progress.index && prevProgress.ratio === progress.ratio
        ? null : Date.now();
    if (!now) return;
    const after = progress.index + progress.ratio;
    tripMapStops.forEach((stop, i) => {
        const p = tripMapStopProgress[i];
        if (p && !stop.rtPassedAt && p.index + p.ratio > before && p.index + p.ratio <= after) {
            stop.rtPassedAt = now;
        }
    });
}

function startTripMapUserLocation() {
    if (!tripMap || typeof navigator === 'undefined' || !navigator.geolocation || tripMapGeoWatchId !== null) return;

    const update = position => {
        const lat = Number(position.coords.latitude), lng = Number(position.coords.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        if (!tripMapUserMarker) {
            tripMapUserMarker = L.circleMarker([lat, lng], {
                radius: 8, color: '#fff', weight: 3, fillColor: '#1769e0', fillOpacity: 1, pane: 'markerPane'
            }).addTo(tripMap).bindPopup(actvT('js.home.myPos','La tua posizione'));
        } else {
            tripMapUserMarker.setLatLng([lat, lng]);
        }
        const accuracy = Number(position.coords.accuracy);
        if (Number.isFinite(accuracy) && typeof L.circle === 'function') {
            if (!tripMapUserAccuracy) {
                tripMapUserAccuracy = L.circle([lat, lng], {
                    radius: accuracy, color: '#1769e0', weight: 1, fillColor: '#1769e0', fillOpacity: 0.12, interactive: false
                }).addTo(tripMap);
            } else {
                tripMapUserAccuracy.setLatLng([lat, lng]).setRadius(accuracy);
            }
        }
        checkTripProximityAlert();
    };
    const fail = error => console.info(actvT('js.td.noUserPos','Posizione utente non disponibile sulla mappa'), error?.message || error);
    if (typeof navigator.geolocation.watchPosition === 'function') {
        tripMapGeoWatchId = navigator.geolocation.watchPosition(update, fail, {
            enableHighAccuracy: true, maximumAge: 15000, timeout: 10000
        });
    } else {
        navigator.geolocation.getCurrentPosition(update, fail, { enableHighAccuracy: true, maximumAge: 15000, timeout: 10000 });
    }
}

/** Disegna/aggiorna i marker dei mezzi vicini al bus seguito (flag nearby
 *  impostato dall'API entro NEARBY_BUS_RADIUS_M metri). Con showAll=true la
 *  stessa funzione disegna tutti i mezzi attivi, usata come fallback quando
 *  il mezzo della corsa non viene trovato. */
function updateNearbyVehicleMarkers(nearby, showAll = false, motionDeadline = null) {
    if (!tripMap) return;
    const seen = new Set();
    (nearby || []).forEach(vehicle => {
        const lat = Number(vehicle.vehicle_position?.lat), lng = Number(vehicle.vehicle_position?.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        const key = String(vehicle.vehicle_id || vehicle.entity_id || vehicle.trip_id || `${lat},${lng}`);
        seen.add(key);
        const lineName = stripLineVariantSuffix(vehicle.route_short_name);
        const headsign = String(vehicle.trip_headsign || vehicle.route_long_name || '').replace(/\\/g, '').trim();
        const distanceLabel = vehicle.nearby_distance_m != null ? formatDistanceMeters(Number(vehicle.nearby_distance_m)) : '';
        const color = normalizeMapColor(vehicle.route_color) || '#5f6b7a';
        const badgeContent = lineName
            ? `<span class="trip-map-nearby-line">${escapeMapHtml(lineName)}</span>`
            : vehicleMarkerIcon();
        const icon = L.divIcon({
            className: 'trip-map-nearby-icon',
            html: `<span class="trip-map-nearby-badge" style="--nearby-color:${color};color:${getContrastTextColor(color)}">${badgeContent}</span>`,
            iconSize: [30, 30],
            iconAnchor: [15, 15]
        });
        const relation = distanceLabel ? 'a ' + distanceLabel + ' dal bus' : (showAll ? '' : 'nelle vicinanze');
        const popup = `<strong>${lineName ? actvT('linesMap.byLine','Linea') + ' ' + escapeMapHtml(lineName) : actvT('js.td.vehicle','Mezzo ACTV')}</strong>`
            + (headsign ? `<br>${escapeMapHtml(headsign)}` : '')
            + (relation ? `<br>${relation}` : '');
        const existing = tripMapNearbyMarkers.get(key);
        if (existing) {
            if (motionDeadline) tripVehicleMotion.move(existing, [lat, lng], { deadline: motionDeadline, onFrame: () => updateOpenTripPopup(existing) });
            else existing.setLatLng([lat, lng]);
            existing.setIcon(icon);
            existing.setPopupContent(popup);
        } else {
            tripMapNearbyMarkers.set(key, L.marker([lat, lng], { icon, zIndexOffset: 500 }).addTo(tripMap).bindPopup(popup));
        }
    });
    tripMapNearbyMarkers.forEach((marker, key) => {
        if (!seen.has(key)) {
            tripVehicleMotion.cancel(marker);
            tripMap.removeLayer(marker);
            tripMapNearbyMarkers.delete(key);
        }
    });
}

/** Tutti i mezzi del servizio automobilistico: usata quando il mezzo della
 *  corsa non viene trovato, per popolare comunque la mappa. */
async function fetchAllServiceVehicles() {
    try {
        const response = await fetch('/api/realtime/vehicles?service=' + (state.service || 'automobilistico'), { cache: 'no-store' });
        if (!response.ok) return [];
        const payload = await response.json();
        return Array.isArray(payload) ? payload : payload.vehicles || [];
    } catch (e) {
        return [];
    }
}

function initRideReminder() {
    const select = document.getElementById('ride-stop');
    if (!select || !tripAlertSupported() || !Array.isArray(state.stopsGTFS) || state.stopsGTFS.length < 2) return;
    const saved = currentRideAlert();
    state.stopsGTFS.forEach((stop, i) => {
        if (!i || !/^\d+$/.test(stop.stop_id) || stop.stop_sequence == null) return;
        const option = new Option((i + 1) + '. ' + stop.stop_name, String(i));
        select.add(option);
        if (saved?.trip === state.tripId && saved.sequence === Number(stop.stop_sequence)) option.selected = true;
    });
    if (select.options.length < 2) return;
    select.parentElement.hidden = false;
    const note = document.getElementById('push-status');
    note.textContent = actvT('profile.single');
    if (select.value) note.textContent = actvT(pushActive ? 'js.push.active' : 'profile.gps');
    select.onchange = async () => {
        if (!select.value) {
            localStorage.removeItem('ride_alert');
            note.textContent = '';
        } else {
            const stop = state.stopsGTFS[Number(select.value)];
            if (await requestNotificationPermission() !== 'granted') {
                select.value = '';
                note.textContent = actvT('js.notif.blocked');
                return;
            }
            localStorage.setItem(PUSH_OPT_IN, '1');
            localStorage.setItem('ride_alert', JSON.stringify({
                trip: state.tripId, stop: String(stop.stop_id), sequence: Number(stop.stop_sequence),
                name: stop.stop_name, lead: localStorage.getItem('alight_stops') === '2' ? 2 : 1,
                expires: Math.floor(Date.now() / 1000) + 14400
            }));
        }
        await syncPush();
        if (select.value && !pushActive) note.textContent = actvT('profile.gps');
    };
}

function checkRideReminder() {
    if (typeof currentRideAlert !== 'function' || pushActive || !tripMapProgress) return;
    const ride = currentRideAlert();
    if (!ride || ride.trip !== state.tripId) return;
    const target = state.stopsGTFS.findIndex(stop => Number(stop.stop_sequence) === ride.sequence);
    const next = state.stopsGTFS.findIndex((stop, index) => !isVisitedMapStop(tripMapStops[index] || stop));
    if (next < 0 || target < next || target - next >= ride.lead) return;
    localStorage.removeItem('ride_alert');
    sendLocalNotification(actvT('profile.getOff'), ride.name, 'trip-alight').catch(() => null);
    const select = document.getElementById('ride-stop');
    if (select) select.value = '';
}

function getTripAlertDistanceM() {
    let value;
    try { value = parseInt(localStorage.getItem(TRIP_ALERT_DISTANCE_KEY) || '0', 10); }
    catch { return 0; }
    return Number.isFinite(value) && value > 0 ? value : 0;
}

function tripAlertSupported() {
    return typeof Notification !== 'undefined'
        && typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        && typeof sendLocalNotification === 'function'
        && typeof requestNotificationPermission === 'function';
}

function setTripAlertNote(text) {
    const note = document.getElementById('trip-map-alert-note');
    if (!note) return;
    note.hidden = !text;
    note.textContent = text || '';
}

function initTripAlert() {
    const select = document.getElementById('trip-map-alert-distance');
    if (!select) return;
    select.value = String(getTripAlertDistanceM());
    if (!tripAlertSupported()) {
        select.disabled = true;
        setTripAlertNote(actvT('js.td.alertUnsupported', 'Notifiche non supportate dal browser'));
        return;
    }
    select.addEventListener('change', onTripAlertDistanceChange);
}

async function onTripAlertDistanceChange() {
    const select = document.getElementById('trip-map-alert-distance');
    const value = parseInt(select?.value, 10) || 0;
    localStorage.setItem(TRIP_ALERT_DISTANCE_KEY, String(value));
    tripAlertNear = false;
    setTripAlertNote('');
    if (!value) return;
    const permission = await requestNotificationPermission();
    if (permission !== 'granted') {
        select.value = '0';
        localStorage.setItem(TRIP_ALERT_DISTANCE_KEY, '0');
        setTripAlertNote(actvT('js.td.alertDenied', 'Notifiche bloccate dal browser'));
        return;
    }
    if (!tripMapUserMarker) setTripAlertNote(actvT('js.td.alertNoPos', 'Attiva la geolocalizzazione per ricevere l\'avviso'));
    checkTripProximityAlert();
}

/** Notifica una sola volta all'ingresso nel raggio; si riarma quando il
 *  mezzo esce di oltre 50 m oltre la soglia (isteresi anti-flapping). */
function checkTripProximityAlert() {
    const radius = getTripAlertDistanceM();
    if (!radius || typeof sendLocalNotification !== 'function') { tripAlertNear = false; return; }
    if (!tripMapVehiclePosition || !tripMapUserMarker) { tripAlertNear = false; return; }
    const user = tripMapUserMarker.getLatLng();
    const dLat = (tripMapVehiclePosition.lat - user.lat) * 111320;
    const dLon = (tripMapVehiclePosition.lng - user.lng) * 111320 * Math.cos(tripMapVehiclePosition.lat * Math.PI / 180);
    const dist = Math.hypot(dLat, dLon);
    if (dist <= radius) {
        if (!tripAlertNear) {
            tripAlertNear = true;
            const lineName = stripLineVariantSuffix(state.line) || state.line || actvT('js.td.trip', 'Corsa ACTV');
            sendLocalNotification(
                actvT('js.td.alertTitle', 'Il mezzo è vicino'),
                actvT('js.td.alertBody', 'Linea {line} a {dist} da te', { line: lineName, dist: formatDistanceMeters(dist) }),
                'trip-proximity'
            ).catch(() => null);
        }
    } else if (dist > radius + 50) {
        tripAlertNear = false;
    }
}

/** Log diagnostico visibile sotto lo status della mappa: raccoglie la
 *  catena di decisione della ricerca del mezzo (match esatto, filtri
 *  posizione/tratta/linea) cosi' si capisce perche' "nessun mezzo attivo". */
const tripDebugLines = [];
function tripDiag(message) {
    const stamp = new Date().toLocaleTimeString('it-IT');
    tripDebugLines.push(`[${stamp}] ${message}`);
    if (tripDebugLines.length > 40) tripDebugLines.splice(0, tripDebugLines.length - 40);
    const log = document.getElementById('trip-debug-log');
    if (log) log.innerHTML = tripDebugLines.map(line => `<div>${escapeMapHtml(line)}</div>`).join('');
}

/** Anche senza mappa aperta aggiorna posizione e progresso del mezzo: la
 *  timeline mostra la distanza bus-fermata lungo la shape refined. */
async function refreshTripVehicle() {
    if (!state.tripId || tripMapVehicleRefreshing) return;
    tripMapVehicleRefreshing = true;
    const status = document.getElementById('trip-map-status');
    if (status) status.innerHTML = `<span class="trip-map-live-dot"></span>${actvT('js.td.searching','Ricerca del mezzo in corso…')}`;
    const diag = TRIP_PAGE_VIEW === 'map' || document.getElementById('trip-debug-log') ? tripDiag : () => {};
    try {
        // Il veicolo della corsa porta il trip_id del dataset realtime
        // (800_*), diverso da quello statico: la richiesta include entrambi
        // e, come rete di sicurezza, tutta la route (il server puo' aver
        // rimappato il trip_id a un terzo id ancora diverso).
        const tripIds = [state.tripId, state.rtFeedTripId].filter(Boolean).join(',');
        const params = new URLSearchParams({ service: state.service || 'automobilistico', tripIds, nearby: NEARBY_BUS_RADIUS_M });
        if (state.lineFull) params.set('routeIds', state.lineFull);
        diag(`Ricerca veicolo — tripId: ${state.tripId}, service: ${state.service || 'automobilistico'}, fermate GTFS caricate: ${state.stopsGTFS?.length ?? 0}`);
        const response = await fetch(`/api/realtime/vehicles?${params.toString()}`, { cache: 'no-store' });
        if (!response.ok) throw new Error(actvT('js.live.noPos','Posizione non disponibile'));
        const payload = await response.json();
        const vehicles = Array.isArray(payload) ? payload : payload.vehicles || [];
        diag(`Feed mirato: ${vehicles.length} veicoli ricevuti`);
        const idMatches = vehicles.filter(item => String(item.trip_id || '') === String(state.tripId) || String(item.trip_id_rt || '') === String(state.tripId));
        diag(`Match per trip_id/trip_id_rt: ${idMatches.length}` +
            (idMatches.length ? ' — ' + idMatches.map(item => `${item.vehicle_label || item.vehicle_id || '?'} (posizione live: ${vehicleHasLivePosition(item) ? 'sì' : 'no'}, route_guess: ${item.route_guess ? 'sì' : 'no'}, ts: ${item.position_timestamp ?? 'n/d'})`).join(' | ') : ''));
        let vehicle = selectTripVehicle(vehicles, state.tripId);
        if (!vehicle && state.rtFeedTripId) vehicle = selectTripVehicle(vehicles, state.rtFeedTripId);
        if (!vehicle && state.rtVehicleId) {
            vehicle = vehicles.find(item => String(item.vehicle_id || '') === String(state.rtVehicleId)
                && vehicleHasLivePosition(item) && !item.route_guess) || null;
        }
        let guessed = false;
        let shownVehicles = null;
        if (!vehicle) {
            // Il mezzo della corsa non e' tracciato: raccogli i mezzi attivi
            // entro TRIP_TRACK_RADIUS_M dalla tratta (tutti se la geometria
            // non e' disponibile) e cerca un candidato plausibile.
            if (tripMapGeometry.length < 2) await ensureTripGeometry().catch(() => null);
            const all = await fetchAllServiceVehicles();
            const active = all.filter(item => vehicleHasLivePosition(item));
            diag(`Feed completo: ${all.length} veicoli, ${active.length} con posizione live (≤120 s), geometria tratta: ${tripMapGeometry.length >= 2 ? tripMapGeometry.length + ' punti' : 'assente'}`);
            const trackVehicles = tripMapGeometry.length >= 2
                ? active.filter(item => distanceToTripTrackMeters([
                    Number(item.vehicle_position.lat), Number(item.vehicle_position.lon)
                ]) <= TRIP_TRACK_RADIUS_M)
                : active;
            const tripLine = stripLineVariantSuffix(state.line);
            const sameLine = tripLine ? trackVehicles.filter(item => stripLineVariantSuffix(item.route_short_name) === tripLine) : [];
            diag(`Entro ${TRIP_TRACK_RADIUS_M} m dalla tratta: ${trackVehicles.length} — sulla linea ${tripLine || '?'}: ${sameLine.length}` +
                (sameLine.length ? ' — ' + sameLine.map(item => item.vehicle_label || item.vehicle_id || item.route_short_name || '?').join(', ') : ''));
            // Se il trip_id richiesto porta una release diversa da quella del
            // feed (es. link salvato prima di un aggiornamento GTFS) il match
            // esatto non puo' mai riuscire: lo segnaliamo esplicitamente.
            const requestedRelease = String(state.tripId).match(/_(\d+)_\d+$/)?.[1];
            const feedRelease = all.map(item => String(item.trip_id || '').match(/_(\d+)_\d+$/)?.[1]).find(Boolean)
                || all.map(item => String(item.trip_id_rt || '').match(/_(\d+)_\d+$/)?.[1]).find(Boolean);
            if (requestedRelease && feedRelease && requestedRelease !== feedRelease) {
                diag(`⚠ Release diversa: il link chiede ${requestedRelease}, il feed realtime espone ${feedRelease} — il trip_id è di una release GTFS precedente`);
            }
            vehicle = pickLikelyTripVehicle(sameLine);
            guessed = vehicle != null;
            diag(vehicle ? `Candidato stimato: ${vehicle.vehicle_label || vehicle.vehicle_id || '?'} (linea ${vehicle.route_short_name || '?'})` : 'Nessun candidato plausibile');
            // Gli altri mezzi della stessa linea restano visibili accanto al
            // candidato scelto; senza candidato si vedono tutti i mezzi.
            shownVehicles = guessed ? sameLine.filter(item => item !== vehicle) : trackVehicles;
        } else {
            diag(`Mezzo identificato: ${vehicle.vehicle_label || vehicle.vehicle_id || '?'} (match esatto)`);
        }
        const lat = Number(vehicle?.vehicle_position?.lat), lng = Number(vehicle?.vehicle_position?.lon);
        const motionDeadline = tripMotionDeadline();
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
            clearTripVehicle();
            tripMapAllVehicles = shownVehicles || [];
            updateNearbyVehicleMarkers(tripMapAllVehicles, true, motionDeadline);
            if (status) status.innerHTML = `<span class="trip-map-live-dot offline"></span>${tripMapAllVehicles.length
                ? actvT('js.td.noVehicleAll', 'Mezzo non rilevato — {count} mezzi attivi vicino alla tratta', { count: tripMapAllVehicles.length })
                : actvT('js.td.noVehicle', 'Nessun mezzo attivo rilevato su questa corsa')}`;
            return;
        }
        tripMapAllVehicles = guessed ? shownVehicles : [];
        updateNearbyVehicleMarkers(guessed ? shownVehicles : vehicles.filter(item => item.nearby === true), guessed, motionDeadline);
        const vehicleKey = tripVehicleKey(vehicle);
        const sameVehicle = vehicleKey != null && tripMapVehicleKey === vehicleKey;
        tripMapVehicleKey = vehicleKey;
        tripMapVehicleObservedAt = vehicle.position_timestamp ?? Date.now() / 1000;
        // La sequenza del feed usa la numerazione del dataset realtime, non
        // quella GTFS: la prima fermata con stima RT e' la prossima da
        // servire e da' il vincolo corretto per il progresso sulla tratta.
        // Per il mezzo stimato (corsa diversa) il vincolo resta nullo: la sua
        // sequenza appartiene a un altro trip_id e azzererebbe il progresso.
        const nextRtStop = (state.mergedStops || []).find(s => s.rtTimeline);
        tripMapVehicleSequence = guessed
            ? null
            : (nextRtStop != null ? Number(nextRtStop.stop_sequence) : vehicle.current_stop_sequence);
        tripMapVehicleGuessed = guessed;
        tripMapVehiclePosition = { lat, lng };
        // La shape puo' non essere ancora stata caricata se la mappa non e'
        // mai stata aperta: serve per proiettare posizione e fermate.
        if (!tripMapGeometry.length) await ensureTripGeometry().catch(() => null);
        updateTripMapProgress(tripMapVehiclePosition);
        if (!guessed) checkRideReminder();
        if (tripMap) {
            const popup = `<strong>Linea ${state.line || ''}</strong><br>${guessed ? actvT('js.td.probablePos', 'Posizione stimata') : 'Posizione rilevata in tempo reale'}`;
            const icon = L.divIcon({
                className: `trip-map-bus-icon${guessed ? ' trip-map-bus-guessed' : ''}`,
                html: vehicleMarkerIcon(),
                iconSize: [42, 42],
                iconAnchor: [21, 21]
            });
            if (!tripMapVehicleMarker) {
                tripMapVehicleMarker = L.marker([lat, lng], { icon, zIndexOffset: 1000 }).addTo(tripMap).bindPopup(popup);
            } else {
                if (sameVehicle) tripVehicleMotion.move(tripMapVehicleMarker, [lat, lng], { deadline: tripMotionDeadline(), geometry: guessed || !tripMapShape?.shape?.length ? null : tripMapGeometry, requireGeometry: state.service !== 'navigation', onFrame: () => updateOpenTripPopup(tripMapVehicleMarker) });
                else {
                    tripVehicleMotion.cancel(tripMapVehicleMarker);
                    tripMapVehicleMarker.setLatLng([lat, lng]);
                }
                tripMapVehicleMarker.setIcon(icon);
                tripMapVehicleMarker.setPopupContent(popup);
            }
        }
        if (status) status.innerHTML = guessed
            ? `<span class="trip-map-live-dot"></span>${actvT('js.td.probableVehicle', 'Posizione probabile del mezzo')}`
            : `<span class="trip-map-live-dot"></span>Posizione GPS · ${vehicle.position_timestamp ? 'rilevata ' + new Date(vehicle.position_timestamp * 1000).toLocaleTimeString('it-IT') : 'ora rilevamento non disponibile'}`;
        checkTripProximityAlert();
    } catch (error) {
        clearTripVehicle();
        if (status) status.textContent = error.message;
    } finally {
        tripMapVehicleRefreshing = false;
    }
}

function errorPopup(message) {
    if (!document.querySelector('.error-container')) {
        const container = document.createElement('div');
        container.className = 'error-container';
        document.body.appendChild(container);
    }
    const popup = document.createElement('div');
    popup.className = 'error-popup';
    popup.innerHTML = `
    <div class="error-popup">
        <div class="error-popup-content">
            <div class="error-popup-header">
                <div class="error-popup-icon">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M12 2C6.48 2 2 6.48 2 12C2 17.52 6.48 22 12 22C17.52 22 22 17.52 22 12C22 6.48 17.52 2 12 2ZM13 17H11V15H13V17ZM13 13H11V7H13V13Z" fill="#EF4444"/>
                    </svg>
                </div>
                <div class="error-popup-title">Errore</div>
                <button class="btn btn-danger btn-close" onclick="errorPopupClose()"></button>
            </div>
            <div class="error-popup-message">
                ${message}
            </div>
        </div>
    </div>
    <hr>
    `;
    document.querySelector('.error-container').appendChild(popup);
}

function errorPopupClose() {

    // Rimuovi il container se è l'ultimo elemento
    if (document.querySelector('.error-container').children.length === 1) {
        document.querySelector('.error-container').remove();
        return;
    }

    const popup = document.querySelector('.error-popup');
    popup.remove();
}

/** Allinea l'intera sequenza RT al GTFS: prima l'ordine, poi la distanza oraria. */
function alignRealtimeStops(gtfsStops, realtimeStops) {
    const rows = gtfsStops.length;
    const cols = realtimeStops.length;
    const scores = Array.from({ length: rows + 1 }, () => Array(cols + 1));
    const better = (a, b) => a.matches > b.matches
        || (a.matches === b.matches && a.distance < b.distance);
    for (let i = rows; i >= 0; i--) {
        for (let j = cols; j >= 0; j--) {
            if (i === rows && j === cols) {
                scores[i][j] = { matches: 0, distance: 0 };
                continue;
            }
            let best = i < rows ? { ...scores[i + 1][j], action: 'skipGTFS' }
                : { ...scores[i][j + 1], action: 'skipRT' };
            if (j < cols) {
                const skip = { ...scores[i][j + 1], action: 'skipRT' };
                if (better(skip, best)) best = skip;
            }
            if (i < rows && j < cols) {
                const name = normalizeStopName(gtfsStops[i].stop_name);
                const realtimeId = realtimeStops[j].stop_id;
                const sameStop = realtimeId != null
                    ? String(gtfsStops[i].stop_id) === String(realtimeId)
                    : name && name === normalizeStopName(realtimeStops[j].stop);
                if (sameStop) {
                    const scheduled = toAbsMinutes(gtfsStops[i].arrival_time || gtfsStops[i].departure_time);
                    const realtime = toAbsMinutes(realtimeStops[j].time);
                    const diff = scheduled == null || realtime == null ? 0 : Math.abs(scheduled - realtime);
                    const next = scores[i + 1][j + 1];
                    const match = { matches: next.matches + 1,
                        distance: next.distance + Math.min(diff, 1440 - diff), action: 'match' };
                    if (better(match, best)) best = match;
                }
            }
            scores[i][j] = best;
        }
    }
    const aligned = new Map();
    let i = 0, j = 0;
    while (i < rows || j < cols) {
        const action = scores[i][j].action;
        if (action === 'match') { aligned.set(i++, j++); }
        else if (action === 'skipGTFS') i++;
        else j++;
    }
    return aligned;
}

function mergeStops() {
    const merged = [];
    const aligned = alignRealtimeStops(state.stopsGTFS, state.stopsJSON);
    const usedRealtime = new Set(aligned.values());

    state.stopsGTFS.forEach((gtfsStop, index) => {
        const jsonItem = aligned.has(index) ? state.stopsJSON[aligned.get(index)] : null;

        const mergedItem = {
            ...gtfsStop,
            // Se esiste JSON, prendi i dati da lì, altrimenti usa GTFS;
            // un update senza orario ricade sul tempo di linea, mai undefined
            arrival_time: jsonItem?.time ?? gtfsStop.arrival_time,
            departure_time: jsonItem?.time ?? gtfsStop.departure_time,
            // Orario di linea preservato: il realtime sovrascrive arrival_time
            scheduled_arrival: gtfsStop.arrival_time,
            // RT dalla timeline principale (stopsJSON), distinto dall'arricchimento
            // delle fermate precedenti fatto da getPreviousStopsRealTime
            rtTimeline: !!jsonItem,
            // Aggiungi flag per sapere da dove provengono i dati
            hasRealTime: !!jsonItem && jsonItem.isRealtime !== false,
            hasGTFS: true
        };

        merged.push(mergedItem);

    });

    // Mantieni visibili eventuali punti RT assenti dal percorso GTFS.
    state.stopsJSON.forEach((jsonItem, index) => {
        if (!usedRealtime.has(index)) {
            // arrival_time serve a updateSingleStopInTimeline: gli item RT
            // hanno solo .time, senza alias arriverebbe undefined.
            merged.push({ ...jsonItem, arrival_time: jsonItem.time, hasRealTime: jsonItem.isRealtime !== false, hasGTFS: false });
        }
    });

    return merged;
}

/** "HH:MM[:SS]" → minuti del giorno; accetta anche formati "N'" relativi. */
function toMinutesLocal(t) {
    if (t == null) return null;
    const s = String(t);
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) {
        const [h, m] = s.split(':').map(Number);
        return h * 60 + m;
    }
    return null;
}

/** Come toMinutesLocal, ma converte anche i countdown del feed ("4'") in
 *  minuti assoluti del giorno (now + N). */
function toAbsMinutes(t) {
    const abs = toMinutesLocal(t);
    if (abs != null) return abs % 1440;
    const rel = String(t ?? '').trim().match(/^(\d+)['’]?$/);
    if (!rel) return null;
    const now = new Date();
    return (now.getHours() * 60 + now.getMinutes() + parseInt(rel[1], 10)) % 1440;
}

function normalizeStopName(value) {
    return String(value ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[’`´]/g, "'")
        .replace(/[^a-zA-Z0-9]+/g, ' ')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase();
}

async function getPreviousStopsRealTime_block() {
    // 1. Trova l'indice (corretto con .some per sicurezza)
    let currentStopIdSplitted = String(state.currentStopId || '').split("-");
    const currentStopIndex = state.mergedStops.findIndex(stop =>
        currentStopIdSplitted.some(id => stop.stop_id == id)
    );

    let previousStops = state.mergedStops.slice(0, currentStopIndex);

    // 2. Trasformiamo il forEach in una lista di Promesse usando .map()
    const stopPromises = previousStops.map(async (stop) => {
        const dataUrl = stop.data_url;
        let tripList = await returnTripList(dataUrl);

        // 3. Anche qui usiamo .map per gestire i trip interni
        const tripPromises = tripList.map(async (trip) => {
            let guard = (state.lineFull === trip.line && state.destination === trip.destination);

            if (guard) {
                let offset = Math.min(2, trip.timingPoints.length);
                let penumtimoTP = trip.timingPoints[trip.timingPoints.length - offset];
                if (!penumtimoTP) return;

                let tid = await fetchTripId(
                    trip.line.split('_')[0],
                    trip.destination,
                    state.today,
                    penumtimoTP.time,
                    penumtimoTP.stop,
                    trip.lineId
                );

                if (tid == state.tripId) {
                    stop.arrival_time = trip.time;
                    stop.departure_time = trip.time;
                    stop.hasRealTime = true;
                }
            }
        });

        // Aspettiamo che tutti i trip di questa fermata siano processati
        await Promise.all(tripPromises);
    });

    // 4. Aspettiamo che TUTTE le fermate siano state elaborate
    await Promise.all(stopPromises);


    // 5. Ora puoi renderizzare in sicurezza
    renderTimeline();
}

/** Match conservativo sul seguito della corsa, senza risolvere di nuovo il trip_id. */
function selectPreviousStopTrip(trips, lineFull, timeline, expectedStop = null) {
    if (!timeline.length) return null;
    const first = timeline[0];
    const firstName = normalizeStopName(first.stop);
    const firstMin = toAbsMinutes(first.time);
    if (!firstName || firstMin == null) return null;

    const candidates = trips.filter(trip => {
        if (trip.line !== lineFull || trip.real !== true) return false;
        if (expectedStop) {
            const passageId = String(trip.stop ?? '').trim();
            const expectedId = String(expectedStop.stop_id);
            if (passageId) {
                if (passageId !== expectedId) return false;
            } else {
                // Senza ID nel passaggio e con un feed a piu direzioni non
                // si puo scegliere la banchina in base al solo nome.
                const feedIds = String(expectedStop.data_url || '').replace(/-web-aut$/, '').split('-');
                if (feedIds.length !== 1 || feedIds[0] !== expectedId) return false;
            }
        }
        const points = Array.isArray(trip.timingPoints) ? trip.timingPoints : [];
        const anchors = points.filter(point => normalizeStopName(point.stop) === firstName);
        // Un'ancora ripetuta non identifica un'occorrenza della fermata.
        if (anchors.length !== 1 || toAbsMinutes(anchors[0].time) !== firstMin) return false;
        const start = points.indexOf(anchors[0]);
        const continuation = points.slice(start);
        if (continuation.length !== timeline.length) return false;
        if (!continuation.every((point, index) =>
            normalizeStopName(point.stop) === normalizeStopName(timeline[index].stop)
            && toAbsMinutes(point.time) === toAbsMinutes(timeline[index].time))) return false;

        const candidateMin = toAbsMinutes(trip.time);
        if (candidateMin == null) return false;
        const ahead = ((candidateMin - firstMin + 720) % 1440 + 1440) % 1440 - 720;
        return ahead <= 0;
    });
    // Anche due candidati con lo stesso seguito restano ambigui a monte.
    return candidates.length === 1 ? candidates[0] : null;
}

/** Fermata da centrare quando l'URL non specifica uno stopId: la prima con
 *  orario ancora futuro, altrimenti l'ultima. Il suffisso di data_url (es.
 *  "479-481") e' il formato atteso dall'endpoint passages ACTV. */
function pickDefaultStopId(stops) {
    if (!Array.isArray(stops) || !stops.length) return null;
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    const upcoming = stops.find(stop => {
        const t = toAbsMinutes(stop.arrival_time || stop.departure_time);
        return t != null && ((t - nowMin + 1440) % 1440) <= 720;
    }) || stops[stops.length - 1];
    const suffix = String(upcoming.data_url || '').replace(/-web-aut$/, '');
    return suffix || String(upcoming.stop_id ?? '') || null;
}

async function getPreviousStopsRealTime() {

    const mergedStops = state.mergedStops;
    const timeline = state.stopsJSON;
    // I dettagli per fermata arrivano solo dal feed passages: se non ha
    // risposto nemmeno alla richiesta principale le singole chiamate
    // fallirebbero una per una (o con timeline GTFS-RT non servono affatto).
    if (state.rtTimelineSource !== 'passages') return;
    const currentIds = String(state.currentStopId || '').split('-');
    const currentStopIndex = mergedStops.findIndex(stop => currentIds.includes(String(stop.stop_id)));
    if (currentStopIndex < 0 || !timeline.length) return;
    const previousStops = mergedStops.slice(0, currentStopIndex);

    await Promise.all(previousStops.map(async stop => {
        // I punti della timeline principale sono gia' associati alla corsa.
        if (stop.rtTimeline || !stop.data_url) return;
        // Flag sul dato, non sul DOM: renderTimeline puo' ricostruire la
        // lista mentre la fetch e' in corso e una classe sul vecchio nodo
        // andrebbe persa.
        stop.rtLoading = true;
        updateSingleStopInTimeline(stop, currentStopIndex);
        try {
            const trips = await returnTripList(stop.data_url);
            // Un refresh puo' aver sostituito la timeline durante la richiesta.
            if (state.mergedStops !== mergedStops || state.stopsJSON !== timeline) return;
            const trip = selectPreviousStopTrip(trips, state.lineFull, timeline, stop);
            if (!trip) return;
            stop.arrival_time = trip.time;
            stop.departure_time = trip.time;
            stop.hasRealTime = true;
        } catch (error) {
            console.warn('Realtime fermata precedente non disponibile', { stopId: stop.stop_id, error });
        } finally {
            stop.rtLoading = false;
            updateSingleStopInTimeline(stop, currentStopIndex);
        }
    }));
}

async function returnTripList(dataUrl) {

    let apiBase = "https://oraritemporeale.actv.it/aut/backend/passages/"
    let response = await fetch(apiBase + dataUrl);
    let data = await response.json();
    return data;
}

function updateSingleStopInTimeline(stop, selectedStopIdx, domEl = null) {
    let stopEl;
    if (!domEl) {
        const index = state.mergedStops.indexOf(stop);
        stopEl = document.querySelector(`.stop-item[data-index="${index}"][data-stop-id="${stop.stop_id}"]`);

    } else {
        stopEl = domEl;
    }

    if (!stopEl) return;
    let index = parseInt(stopEl.dataset.index);

    // const rtInfo = state.stopsJSON.find(s => s.stop === stop.stop_name);

    const isSelected = (index === selectedStopIdx);
    // "Passata" non coincide con "senza realtime": il feed RT parte dalla
    // fermata interrogata e NON indica la posizione del bus — le fermate
    // precedenti possono essere ancora da servire. Il passaggio dipende
    // dalla posizione GPS associata alla corsa, non dall'orario trascorso.
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    const arrivalMin = toMinutesLocal(stop.arrival_time);
    // Distanza circolare mod 24h: il GTFS usa ore >24 per le corse dopo
    // mezzanotte ("24:15" = 00:15), un confronto lineare sbaglierebbe il segno.
    const circDiff = arrivalMin == null ? null
        : ((arrivalMin % 1440) - nowMin + 1440) % 1440;
    const isPrevious = isVisitedMapStop(tripMapStops[index] || stop);
    const timeElapsed = circDiff != null && circDiff > 720;
    // Il grigio "no-rt" segnala una fermata non coperta da un feed realtime
    // CHE HA RISPOSTO. Se il canale RT e' del tutto assente (feed irraggiun-
    // gibile, corsa non attiva) tutta la lista resta coi colori normali.
    const rtChannelActive = Array.isArray(state.stopsJSON) && state.stopsJSON.length > 0;

    let statusClass = '';
    if (isPrevious) statusClass = 'passed';
    else if (isSelected) statusClass = 'current current-stop-item';
    else if (!stop.hasRealTime && rtChannelActive) statusClass = 'no-rt';

    // --- GESTIONE VISUALIZZAZIONE ORARIO ---
    let timeDisplay = "--:--";

    if (isPrevious) {
        const sched = stop.scheduled_arrival || stop.arrival_time;
        timeDisplay = stop.rtPassedAt
            ? "Superata · " + new Date(stop.rtPassedAt).toTimeString().slice(0, 5)
            : "Superata · prev. " + String(sched).substring(0, 5);
    } else if (timeElapsed) {
        timeDisplay = (stop.hasRealTime ? 'Stima trascorsa · ' : 'Orario trascorso · ') + String(stop.arrival_time).substring(0, 5);
    } else if (stop.hasRealTime) {
        timeDisplay = formatMinutesRemaining(stop.arrival_time || stop.time || '')
            .replace(/^(\d+)['’]$/, '$1 min') || 'live';
    } else if (arrivalMin == null) {
        timeDisplay = "Info N.D.";
    } else {
        // Orario programmato futuro senza conferma realtime
        timeDisplay = stop.arrival_time.substring(0, 5) + "*";
    }

    if (stop.arrival_time === 'departure') {
        timeDisplay = '< 1 min';
    }

    if (!stop.hasGTFS) {
        return;
    }

    // console.log(stop);

    const stopNameEscaped = encodeURIComponent(stop.stop_name);

    stopEl.className = `stop-item ${statusClass}${stop.rtLoading ? ' rt-loading' : ''}`;
    try {
        stopEl.style.cursor = 'pointer';
        // data_url manca per le fermate non mappate nel feed realtime ACTV
        // (es. navigazione): si ripiega sullo stop_id GTFS.
        const stopIdShort = stop.data_url
            ? stop.data_url.split("-").slice(0, -2).join("-")
            : String(stop.stop_id);
        stopEl.onclick = () => {
            window.location.href = (typeof actvStopUrl === 'function' && stop.stop_name)
                ? actvStopUrl(stop.stop_name)
                : `/aut/stops/stop?id=${stopIdShort}&name=${stopNameEscaped}`;
        };
    } catch (e) {
        console.warn(e);
        stopEl.style.cursor = 'default';
        stopEl.style.backgroundColor = '#2222';
        stopEl.style.borderRadius = '5px';
        stopEl.onclick = () => {
            errorPopup("URL Fermata non disponibile");
        };
    }

    stopEl.innerHTML = `
        <div class="stop-line ${isPrevious ? 'passed' : (!stop.hasRealTime && rtChannelActive ? 'no-rt' : '')}"></div>
        <div class="stop-marker ${statusClass}"></div>
        <div class="stop-content">
            <div class="stop-name">${stop.stop_name}</div>
            <div class="stop-time">${timeDisplay}</div>
        </div>
    `;
}

// Export per Jest
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        formatMinutesRemaining,
        formatDistanceMeters,
        selectTripVehicle,
        updateNearbyVehicleMarkers,
        projectOrderedMapStops,
        updateSingleStopInTimeline,
        getContrastTextColor,
        getMapStopArrowRotation,
        isMapTerminalStop,
        mergeStops,
        normalizeMapColor,
        normalizeStopName,
        selectMatchingTripTimingPoints,
        fetchRealTimeInfo,
        fetchTripStopsTimeline,
        pickNextRealtimeStopId,
        markStopsPassedSince,
        updateHeader,
        selectPreviousStopTrip,
        getPreviousStopsRealTime,
        state
    };
}
