(() => {
function vehicleKey(vehicle) {
    const id = vehicle.vehicle_id || vehicle.entity_id || vehicle.trip_id;
    return id ? `${vehicle.service || ''}:${vehicle.vehicle_id ? 'vehicle' : vehicle.entity_id ? 'entity' : 'trip'}:${id}` : null;
}

function validVehiclePosition(vehicle, now = Date.now() / 1000) {
    const position = vehicle.vehicle_position;
    if (!position || position.lat == null || position.lon == null) return false;
    const lat = Number(position.lat), lon = Number(position.lon);
    return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
        && (vehicle.position_timestamp == null || (now - vehicle.position_timestamp <= 120 && vehicle.position_timestamp <= now + 60));
}

function positionAgeLabel(vehicle) {
    if (vehicle.stale) {
        return actvT('js.live.stalePos','Ultima posizione nota ')
            + (vehicle.position_timestamp ? new Date(vehicle.position_timestamp * 1000).toLocaleTimeString('it-IT') : '');
    }
    return vehicle.position_timestamp
        ? actvT('js.live.posOk','Posizione rilevata ') + new Date(vehicle.position_timestamp * 1000).toLocaleTimeString('it-IT')
        : actvT('js.live.noTime','Ora rilevamento non disponibile');
}

function matchesVehicleFilter(vehicle, query, params = new URLSearchParams(), fields = { line: true, destination: true, tripId: true }) {
    const line = String(vehicle.route_short_name || '').replace(/_(?:UN|EN|US|UM|UL|ES)$/i, '');
    const trip = String(vehicle.trip_id || '');
    const headsign = String(vehicle.trip_headsign || '');
    if (params.get('tripId') && trip !== params.get('tripId')) return false;
    if (params.get('line') && !params.get('line').toLowerCase().split(/[,;]\s*/).includes(line.toLowerCase())) return false;
    if (params.get('destination') && !headsign.toLowerCase().includes(params.get('destination').toLowerCase())) return false;
    // I link alla mappa fissano una corsa o linea anche con campi di ricerca disattivati.
    if (['line', 'destination', 'tripId'].some(key => params.has(key))) return true;
    const terms = String(query || '').split(/[,;\n]+/).map(term => term.trim().toLowerCase()).filter(Boolean);
    if (!terms.length) return true;
    return terms.some(term =>
        (fields.line && line.toLowerCase() === term) ||
        (fields.destination && headsign.toLowerCase().includes(term)) ||
        (fields.tripId && trip.toLowerCase().includes(term))
    );
}

function timeToSec(t) {
    if (!t) return 0;
    const p = t.split(':');
    const sec = (+p[0]) * 3600 + (+p[1]) * 60 + (p[2] ? +p[2] : 0);
    return sec; // Mantieni il giorno di servizio GTFS (24:xx, 25:xx).
}

/**
 * Converte secondi dal mezzanotte in "HH:MM:SS"
 */
function secToTime(t) {
    if (!t) return 0;
    const hours = Math.floor(t / 3600);
    const minutes = Math.floor((t % 3600) / 60);
    const seconds = t % 60;
    return `${hours}:${minutes}:${seconds}`;
}

/**
 * Calcola la distanza tra due coordinate (m)
 */
function getDist(lat1, ln1, lat2, ln2) {
    const R = 6371e3;
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δφ = (lat2 - lat1) * Math.PI / 180;
    const Δλ = (ln2 - ln1) * Math.PI / 180;
    const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
              Math.cos(φ1) * Math.cos(φ2) *
              Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Interpolazione precisa lungo la shape
 */
function interpolateWithShape(stops, shape, nowSec, delaySec = 0, requireGeometry = false) {
    if (!stops || stops.length === 0) return null;

    const times = [];
    stops.forEach(stop => {
        let time = timeToSec(stop.arrival_time || stop.departure_time);
        while (times.length && time < times[times.length - 1]) time += 86400;
        times.push(time);
    });
    const firstSec = times[0];
    const lastSec = times[times.length - 1];
    // Align wall-clock time to this service interval before applying delay.
    const midpoint = (firstSec + lastSec) / 2;
    const serviceNow = nowSec + Math.round((midpoint - nowSec) / 86400) * 86400;
    const virtualNowSec = serviceNow - delaySec;

    stops.forEach( (stop) => {
        let real_stop_id = stop.data_url ? stop.data_url.replace(/-web-aut$/, "") : String(stop.stop_id || "");
        stop.real_stop_id = real_stop_id;
    });


    // Capolinea iniziale
    if (virtualNowSec <= firstSec) {
        return {
            lat: parseFloat(stops[0].stop_lat),
            lng: parseFloat(stops[0].stop_lon),
            nextStop: stops[0].stop_name,
            nextStopId: stops[0].real_stop_id,
            prevStop: null,
            progress: 0,
            nextTime: stops[0].arrival_time
        };
    }

    // Capolinea finale
    if (virtualNowSec >= lastSec) {
        return null;
    }

    // Trova il segmento GTFS corrente
    let segment = null;
    for (let i = 0; i < stops.length - 1; i++) {
        let aSec = times[i];
        let bSec = times[i + 1];

        // Gestione mezzanotte: se b < a, b è il giorno dopo
        if (bSec < aSec) bSec += 86400;

        if (virtualNowSec >= aSec && virtualNowSec <= bSec) {
            segment = {
                idx: i,
                progress: (bSec - aSec) > 0 ? (virtualNowSec - aSec) / (bSec - aSec) : 0,
                stopA: stops[i],
                stopB: stops[i + 1]
            };
            break;
        }
    }

    // console.log("Linea 198", segment);


    if (!segment) return null;

    function stopFallback() {
        const latA = parseFloat(segment.stopA.stop_lat);
        const lngA = parseFloat(segment.stopA.stop_lon);
        const latB = parseFloat(segment.stopB.stop_lat);
        const lngB = parseFloat(segment.stopB.stop_lon);
        return {
            lat: requireGeometry ? latA : latA + (latB - latA) * segment.progress,
            lng: requireGeometry ? lngA : lngA + (lngB - lngA) * segment.progress,
            nextStop: segment.stopB.stop_name,
            nextStopId: segment.stopB.real_stop_id,
            prevStop: segment.stopA.stop_name,
            nextTime: segment.stopB.arrival_time
        };
    }

    if (!Array.isArray(shape) || shape.length < 2) return stopFallback();

    // Identifica gli indici della shape corrispondenti alle fermate A e B
    // (Cerchiamo il punto della shape più vicino a ciascuna fermata)
    function findNearest(lat, lon) {
        let minD = Infinity, bestIdx = 0;
        for (let i = 0; i < shape.length; i++) {
            const d = getDist(lat, lon, shape[i].lat, shape[i].lng);
            if (d < minD) { minD = d; bestIdx = i; }
        }
        return bestIdx;
    }

    const idxA = findNearest(segment.stopA.stop_lat, segment.stopA.stop_lon);
    const idxB = findNearest(segment.stopB.stop_lat, segment.stopB.stop_lon);

    if (idxA >= idxB) return stopFallback();

    // Calcola distanze cumulative tra idxA e idxB
    const subShape = shape.slice(idxA, idxB + 1);
    let dists = [0];
    let totalD = 0;
    for (let i = 1; i < subShape.length; i++) {
        totalD += getDist(subShape[i-1].lat, subShape[i-1].lng, subShape[i].lat, subShape[i].lng);
        dists.push(totalD);
    }

    const targetD = totalD * segment.progress;

    // Trova il punto esatto sulla shape
    for (let i = 0; i < dists.length - 1; i++) {
        if (targetD >= dists[i] && targetD <= dists[i+1]) {
            const segProg = (dists[i+1] - dists[i]) > 0 ? (targetD - dists[i]) / (dists[i+1] - dists[i]) : 0;
            const p1 = subShape[i];
            const p2 = subShape[i+1];
            return {
                lat: parseFloat(p1.lat) + (parseFloat(p2.lat) - parseFloat(p1.lat)) * segProg,
                lng: parseFloat(p1.lng) + (parseFloat(p2.lng) - parseFloat(p1.lng)) * segProg,
                nextStop: segment.stopB.stop_name,
                nextStopId: segment.stopB.real_stop_id,
                prevStop: segment.stopA.stop_name,
                nextTime: segment.stopB.arrival_time
            };
        }
    }

    // Ultimo punto della sub-shape come fallback
    return {
        lat: subShape[subShape.length-1].lat,
        lng: subShape[subShape.length-1].lng,
        nextStop: segment.stopB.stop_name,
        nextStopId: segment.stopB.real_stop_id,
        prevStop: segment.stopA.stop_name,
        nextTime: segment.stopB.arrival_time
    };
}


/**
 * liveBusMap.js
 * Mappa in tempo reale dei bus ACTV in servizio.
 * Carica i bus in modo asincrono — ogni marker appare sulla mappa appena possibile.
 * Supporta filtri client-side per route_short_name, tripId, routeId.
 */

document.addEventListener('DOMContentLoaded', () => {

    // ── Costanti ──────────────────────────────────────────────
    const MAX_CONCURRENT = 6;        // Fetch paralleli massimi
    const REFRESH_INTERVAL = 25_000; // Auto-refresh ogni 25s
    const BUS_COLORS = [
        '#009E61', '#0152BB', '#E30613', '#FF9800',
        '#800080', '#00838F', '#C62828', '#1565C0',
        '#2E7D32', '#EF6C00', '#6A1B9A', '#00695C',
        '#AD1457', '#283593'
    ];

    // ── DOM refs ──────────────────────────────────────────────
    const filterInput  = document.getElementById('filter-input');
    const filterClear  = document.getElementById('filter-clear');
    const btnRefresh   = document.getElementById('btn-refresh');
    const btnSearchHistory = document.getElementById('btn-search-history');
    const searchHistoryPanel = document.getElementById('search-history-panel');
    const btnSettings = document.getElementById('btn-map-settings');
    const settingsPanel = document.getElementById('map-settings-panel');
    const fieldSwitches = document.querySelectorAll('[data-search-field]');
    let searchFields = { line: true, destination: true, tripId: true };
    try {
        const saved = JSON.parse(localStorage.getItem('actv-live-map-search-fields') || '{}');
        Object.keys(searchFields).forEach(key => { if (typeof saved?.[key] === 'boolean') searchFields[key] = saved[key]; });
    } catch (_) { /* Usa i campi predefiniti se le preferenze non sono leggibili. */ }
    const btnMyPosition = document.getElementById('btn-my-position');
    const busDetailsPanel = document.getElementById('bus-details-panel');
    const busDetailsContent = document.getElementById('bus-details-content');
    const busDetailsClose = document.getElementById('bus-details-close');
    const btnToggleNd  = document.getElementById('btn-toggle-nd');
    const counterText  = document.getElementById('counter-text');
    const lastUpdateEl = document.getElementById('last-update');
    const spinnerEl    = document.querySelector('#bus-counter .spinner-small');
    const serviceButtons = document.querySelectorAll('.service-switch-btn');
    const savedServiceMode = new URLSearchParams(window.location.search).get('service') || localStorage.getItem('actv-live-map-service');
    let serviceMode = ['both', 'navigation', 'automobilistico'].includes(savedServiceMode) ? savedServiceMode : 'both';
    let ndHidden = localStorage.getItem('actv-live-map-hide-nd') !== 'false';

    function updateNdToggle() {
        btnToggleNd.checked = !ndHidden;
    }

    function updateSearchFields() {
        fieldSwitches.forEach(input => { input.checked = searchFields[input.dataset.searchField]; });
        document.getElementById('search-fields-warning').classList.toggle('hidden', Object.values(searchFields).some(Boolean));
        filterInput.placeholder = searchFields.line ? 'Cerca: 5E, 21, …' : searchFields.destination ? actvT('js.live.phDest','Cerca destinazioni…') : searchFields.tripId ? actvT('js.live.phTrip','Cerca ID corsa…') : actvT('js.live.enableField','Attiva un campo nelle impostazioni');
    }

    function clearBusMarkers() {
        if (abortCtrl) abortCtrl.abort();
        busMarkers.forEach(removeBusMarkerEntry);
        busMarkers.clear();
        sidePanelList.innerHTML = '';
        sidePanel.classList.add('hidden');
    }

    function clearNavigationMarkers() {
        navigationMarkers.forEach(marker => { vehicleMotion.cancel(marker); map.removeLayer(marker); });
        navigationMarkers.clear();
    }
    
    // Side Panel Container (Dynamic creation if missing)
    let sidePanel = document.getElementById('non-rt-panel');
    if (!sidePanel) {
        sidePanel = document.createElement('div');
        sidePanel.id = 'non-rt-panel';
        sidePanel.classList.add('hidden');
        sidePanel.innerHTML = `
            <div class="nr-header" onclick="this.parentElement.classList.toggle('collapsed')">
                <span>Bus non monitorati</span>
                <img src="svg/expand_more.svg" alt="expand_more" style="width:16px">
            </div>
            <ul class="nr-list"></ul>
        `;
        document.body.appendChild(sidePanel);
    }
    const sidePanelList = sidePanel.querySelector('.nr-list');

    function updateServiceButtons() {
        serviceButtons.forEach(button => {
            const enabled = serviceMode === 'both' || button.dataset.service === serviceMode;
            button.classList.toggle('active', enabled);
            button.setAttribute('aria-pressed', String(enabled));
        });
    }
    updateServiceButtons();
    serviceButtons.forEach(button => {
        button.addEventListener('click', () => {
            // Almeno un servizio resta attivo; entrambi i pulsanti accesi mostrano tutta la rete.
            serviceMode = serviceMode === 'both'
                ? (button.dataset.service === 'navigation' ? 'automobilistico' : 'navigation')
                : serviceMode === button.dataset.service ? serviceMode : 'both';
            localStorage.setItem('actv-live-map-service', serviceMode);
            updateServiceButtons();
            if (serviceMode === 'navigation') clearBusMarkers();
            if (serviceMode === 'automobilistico') clearNavigationMarkers();
            loadBuses();
            loadNavigationVehicles();
        });
    });

    // ── Mappa Leaflet ─────────────────────────────────────────
    const map = L.map('map', {
        attributionControl: true,
        zoomControl: true,
        maxZoom: 19
    }).setView([45.4384, 12.3359], 12);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19
    }).addTo(map);

    // ── Tooltip flottante sopra i bus ─────────────────────────
    // I popup Leaflet restano ritagliati dentro il container della mappa:
    // questo tooltip vive nel body, segue il marker e puo' uscire dai bordi.
    const busTooltip = document.createElement('div');
    busTooltip.id = 'bus-map-tooltip';
    busTooltip.className = 'bus-map-tooltip hidden';
    document.body.appendChild(busTooltip);
    let tooltipAnchor = null;
    let tooltipSource = null;

    function positionBusTooltip() {
        if (!tooltipAnchor || busTooltip.classList.contains('hidden')) return;
        const latlng = tooltipAnchor();
        if (!latlng) { closeBusTooltip(); return; }
        const pt = map.latLngToContainerPoint(latlng);
        const rect = map.getContainer().getBoundingClientRect();
        const halfW = busTooltip.offsetWidth / 2;
        const x = Math.min(Math.max(rect.left + pt.x, halfW + 8), window.innerWidth - halfW - 8);
        busTooltip.style.left = `${x}px`;
        busTooltip.style.top = `${rect.top + pt.y - 18}px`;
    }

    function openBusTooltip(html, anchorFn, source = null) {
        tooltipAnchor = anchorFn;
        tooltipSource = source;
        busTooltip.innerHTML = `<button class="bus-map-tooltip-close" type="button" aria-label="${actvT('routeFinder.close','Chiudi')}">&times;</button>` + html;
        busTooltip.classList.remove('hidden');
        positionBusTooltip();
    }

    function closeBusTooltip() {
        tooltipAnchor = null;
        tooltipSource = null;
        busTooltip.classList.add('hidden');
    }

    busTooltip.addEventListener('click', e => {
        if (e.target.closest('.bus-map-tooltip-close')) closeBusTooltip();
    });

    // Swipe verso il basso per chiudere (mobile)
    let tooltipTouchY = null;
    busTooltip.addEventListener('touchstart', e => { tooltipTouchY = e.touches[0].clientY; }, { passive: true });
    busTooltip.addEventListener('touchend', e => {
        if (tooltipTouchY != null && e.changedTouches[0].clientY - tooltipTouchY > 50) closeBusTooltip();
        tooltipTouchY = null;
    });

    // Tap/click fuori dal tooltip lo chiude
    document.addEventListener('pointerdown', e => {
        if (!busTooltip.classList.contains('hidden') && !busTooltip.contains(e.target)) closeBusTooltip();
    }, true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeBusTooltip(); });

    // Il tooltip segue il marker quando la mappa si muove
    map.on('move zoom viewreset resize', positionBusTooltip);
    window.addEventListener('resize', positionBusTooltip);

    // Converte i popup Leaflet nel tooltip flottante
    map.on('popupopen', e => {
        const content = e.popup.getContent();
        const source = e.popup._source;
        map.closePopup();
        const html = typeof content === 'string' ? content : (content?.outerHTML || '');
        if (!html) return;
        openBusTooltip(html, () => source?.getLatLng?.(), source);
        // Se il marker sparisce (refresh posizioni) il tooltip si chiude
        source?.once?.('remove', () => { if (tooltipSource === source) closeBusTooltip(); });
    });

    // ── Stato ─────────────────────────────────────────────────
    let busMarkers = new Map(); // vehicle identity (GPS) or tripId (estimated) -> marker data
    let navigationMarkers = new Map();
    let navigationLoadVersion = 0;
    let navigationColors = new Map();
    let navigationColorsPromise = null;
    let abortCtrl = null;       // Per annullare fetch in corso
    let busLoadRunning = false;
    let refreshTimer = null;
    let stopCache = new Map();  // Cache per i passaggi alle fermate
    let selectedShapeTripId = null;
    let userPositionMarker = null;
    let userAccuracyCircle = null;
    const SEARCH_HISTORY_KEY = 'actv-live-map-search-history';
    const MIN_VEHICLE_MOTION_MS = 1500;
    const instantVehicleMotion = {
        move(marker, target) { marker?.setLatLng?.(target); },
        cancel() {},
        cancelAll() {}
    };
    const vehicleMotion = globalThis.ACTVVehicleMotion?.createController({ duration: REFRESH_INTERVAL }) || instantVehicleMotion;

    function motionNow() {
        return globalThis.performance?.now?.() ?? Date.now();
    }

    function cycleMotionDeadline(interval = REFRESH_INTERVAL) {
        return motionNow() + Math.max(MIN_VEHICLE_MOTION_MS, interval);
    }

    function moveVehicleMarker(marker, target, deadline, geometry, requireGeometry = true) {
        vehicleMotion.move(marker, target, { deadline, geometry, requireGeometry, onFrame: positionBusTooltip });
    }

    function removeBusMarkerEntry(item) {
        if (!item) return;
        vehicleMotion.cancel(item.marker);
        map.removeLayer(item.marker);
        if (item.polyline) map.removeLayer(item.polyline);
    }

    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char]));
    }

    function getSearchHistory() {
        try {
            const value = JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || '[]');
            return Array.isArray(value) ? value.filter(item => typeof item === 'string' && item.trim()).slice(0, 10) : [];
        } catch (_) { return []; }
    }

    function renderSearchHistory() {
        const history = getSearchHistory();
        searchHistoryPanel.innerHTML = `<div class="map-panel-heading"><h2>${actvT('liveMap.recentSearches','Ricerche recenti')}</h2>${history.length ? '<button type="button" class="history-clear" data-clear-history>Svuota</button>' : ''}</div>`
            + (history.length
                ? history.map((value, index) => `<div class="search-history-row"><button type="button" class="search-history-item" data-query="${escapeHtml(value)}"><span>${escapeHtml(value)}</span></button><button type="button" class="history-remove" data-remove-history="${index}" aria-label="Rimuovi ricerca ${escapeHtml(value)}">Rimuovi</button></div>`).join('')
                : `<p class="search-history-empty">${actvT('js.live.histEmpty','Le ricerche confermate con Invio compariranno qui. Puoi cercare più linee, ad esempio 5E, 21.')}</p>`);
    }

    function rememberSearch(value) {
        const query = String(value || '').trim();
        if (!query) return;
        const history = [query, ...getSearchHistory().filter(item => item.toLowerCase() !== query.toLowerCase())].slice(0, 10);
        localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history));
        renderSearchHistory();
    }

    map.on('zoomend moveend', updateMarkerSizes);
    // Also trigger after load
    let busReloadPending = false;
    const originalLoadBuses = loadBuses;
    loadBuses = async function() {
        // Non avviare un nuovo ciclo mentre il precedente sta ancora
        // interrogando PHP: AbortController annulla il browser, ma le
        // richieste già arrivate a PHP-FPM continuano a occupare worker.
        if (busLoadRunning) { busReloadPending = true; return; }
        busLoadRunning = true;
        try {
            await originalLoadBuses.apply(this, arguments);
            updateMarkerSizes();
        } finally {
            busLoadRunning = false;
            if (busReloadPending) { busReloadPending = false; void loadBuses(); }
        }
    };

    // ── Event listeners e Inizializzazione ──────────────────

    // Inizializza filtro da URL se presente
    const initParams = new URLSearchParams(window.location.search);
    // I filtri dei link restano vincoli esatti fino alla modifica della ricerca.
    filterInput.value = [initParams.get('line'), initParams.get('destination'), initParams.get('tripId')].filter(Boolean).join(', ');

    window.bindMapViews?.(map, () => serviceMode, () => filterInput.value.trim());
    let filterTimeout = null;
    function applySearch() {
        clearTimeout(filterTimeout);
        loadBuses();
        loadNavigationVehicles();
    }
    function clearUrlFilters() {
        const url = new URLSearchParams(window.location.search);
        ['line', 'destination', 'tripId', 'tripIds', 'tripGroups'].forEach(key => url.delete(key));
        window.history.replaceState({}, '', window.location.pathname + (url.size ? '?' + url : ''));
    }
    function setPanel(panel, button, open) {
        panel.classList.toggle('hidden', !open);
        button.setAttribute('aria-expanded', String(open));
    }
    function closePanels() {
        setPanel(searchHistoryPanel, btnSearchHistory, false);
        setPanel(settingsPanel, btnSettings, false);
    }
    filterInput.addEventListener('input', () => {
        clearTimeout(filterTimeout);
        clearUrlFilters();
        closePanels();
        filterTimeout = setTimeout(applySearch, 400);
    });
    filterInput.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            rememberSearch(filterInput.value);
            closePanels();
            applySearch();
        }
    });
    renderSearchHistory();
    btnSearchHistory.addEventListener('click', () => {
        const open = searchHistoryPanel.classList.contains('hidden');
        closePanels();
        setPanel(searchHistoryPanel, btnSearchHistory, open);
    });
    searchHistoryPanel.addEventListener('click', event => {
        if (event.target.closest('[data-clear-history]')) {
            localStorage.removeItem(SEARCH_HISTORY_KEY);
            renderSearchHistory();
            btnSearchHistory.focus();
            return;
        }
        const remove = event.target.closest('[data-remove-history]');
        if (remove) {
            const history = getSearchHistory();
            history.splice(Number(remove.dataset.removeHistory), 1);
            localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history));
            renderSearchHistory();
            btnSearchHistory.focus();
            return;
        }
        const item = event.target.closest('[data-query]');
        if (!item) return;
        filterInput.value = item.dataset.query;
        clearUrlFilters();
        rememberSearch(filterInput.value);
        closePanels();
        filterInput.focus();
        applySearch();
    });
    btnSettings.addEventListener('click', () => {
        const open = settingsPanel.classList.contains('hidden');
        closePanels();
        setPanel(settingsPanel, btnSettings, open);
    });
    settingsPanel.querySelector('[data-close-panel]').addEventListener('click', () => {
        closePanels();
        btnSettings.focus();
    });
    document.addEventListener('click', event => {
        if (!event.target.closest('#map-toolbar')) closePanels();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            if (settingsPanel.contains(document.activeElement)) btnSettings.focus();
            if (searchHistoryPanel.contains(document.activeElement)) btnSearchHistory.focus();
            closePanels();
        }
    });
    updateSearchFields();
    fieldSwitches.forEach(input => input.addEventListener('change', () => {
        searchFields[input.dataset.searchField] = input.checked;
        localStorage.setItem('actv-live-map-search-fields', JSON.stringify(searchFields));
        updateSearchFields();
        applySearch();
    }));
    busDetailsClose.addEventListener('click', () => busDetailsPanel.classList.add('hidden'));
    btnMyPosition.addEventListener('click', showUserPosition);

    filterClear.addEventListener('click', () => {
        filterInput.value = '';
        clearTimeout(filterTimeout);
        filterInput.focus();
        // Pulisci anche parametri URL
        clearUrlFilters();
        loadBuses();
        loadNavigationVehicles();
    });

    btnRefresh.addEventListener('click', () => {
        stopCache.clear();
        loadBuses();
        loadNavigationVehicles();
    });

    updateNdToggle();
    btnToggleNd.addEventListener('change', () => {
        ndHidden = !btnToggleNd.checked;
        localStorage.setItem('actv-live-map-hide-nd', ndHidden ? 'true' : 'false');
        updateNdToggle();
        loadBuses();
        loadNavigationVehicles();
    });
    function startAutoRefresh() {
        if (refreshTimer) clearInterval(refreshTimer);
        refreshTimer = setInterval(() => { loadBuses(); loadNavigationVehicles(); }, REFRESH_INTERVAL);
    }

    loadBuses();
    loadNavigationVehicles();
    startAutoRefresh();



    // ── Funzioni ─────────────────────────────────────────────
    // ── Helpers ───────────────────────────────────────────────

    /**
     * Colore deterministico basato sul nome della linea
     */
    function getColor(name) {
        let h = 0;
        for (let i = 0; i < name.length; i++) {
            h = name.charCodeAt(i) + ((h << 5) - h);
        }
        const color = BUS_COLORS[Math.abs(h) % BUS_COLORS.length];
        return color;
    }

    /**
     * Fetch dei dati real-time per una fermata (con caching)
     */
    async function getRealTimeDelay(stopId, lineName, tripHeadsign, gtfsStopSec, signal) {
        // Se la fermata è già in cache da meno di 30s, usa quella
        const now = Date.now();
        if (stopCache.has(stopId)) {
            const entry = stopCache.get(stopId);
            if (now - entry.ts < 30000) {
                return findBestMatch(entry.data, lineName, tripHeadsign, gtfsStopSec);
            }
        }

        try {
            let url = `https://oraritemporeale.actv.it/aut/backend/passages/${stopId}-web-aut`;
            
            const res = await fetch(url, { signal });
            if (!res.ok) return null;
            const data = await res.json();
            // console.log("fetched", url, "data", data);
            
            stopCache.set(stopId, { ts: now, data });
            return findBestMatch(data, lineName, tripHeadsign, gtfsStopSec);
        } catch (e) {
            return null;
        }
    }

    /**
     * Parsing avanzato dell'orario real-time
     * Supporta: "HH:MM", "MM min", "MM'"
     */
    function parseRealTime(rtStr, now) {
        if (!rtStr) return null;
        rtStr = rtStr.trim();
        
        // Formato relativo: "9'", "5 min"
        if (rtStr.includes("'") || rtStr.includes("min")) {
            const minutes = parseInt(rtStr.replace(/[^0-9]/g, ''), 10);
            if (isNaN(minutes)) return null;
            // Aggiungi minuti all'ora corrente
            const d = new Date(now);
            d.setMinutes(d.getMinutes() + minutes);
            return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
        }
        
        // Formato assoluto: "15:40"
        if (rtStr.includes(":")) {
            return timeToSec(rtStr + ":00");
        }
        
        return null;
    }

    /**
     * Trova il miglior match basato su prossimità temporale e similarità destinazione
     */
    function findBestMatch(passages, lineName, tripHeadsign, gtfsStopSec) {
        if (!Array.isArray(passages)) return null;

        passages.forEach(p => {
            p.path = null;
        });

        const candidates = passages.filter(p => {
             // Normalizza nome linea (es. "6L" vs "6L_UM")
             const pLine = p.line ? p.line.split('_')[0] : '';
             return pLine === lineName;
        });

        if (candidates.length === 0) return null;

        let bestMatch = null;
        let bestScore = -Infinity;
        const now = Date.now(); // Per parsing orari relativi

        // Pesi per lo scoring
        const MAX_TIME_DIFF = 3600; // 60 min max differenza
        const TIME_WEIGHT = 0.7;
        const DEST_WEIGHT = 0.3;

        
        candidates.forEach(cand => {
            // 1. Punteggio Tempo
            let timeScore = 0;
            const candSec = parseRealTime(cand.time, now);
            if (candSec === null) return;
            
            if (candSec !== null) {
                // Gestione scavallamento mezzanotte (semplificata)
                let diff = Math.abs(candSec - gtfsStopSec);
                if (diff > 43200) diff = 86400 - diff; // Wrap-around 24h

                if (diff <= MAX_TIME_DIFF) {
                    // Score 1.0 se diff=0, scende linearmente
                    timeScore = 1 - (diff / MAX_TIME_DIFF);
                } else {
                    timeScore = -1; // Troppo distante
                }
            }

            // 2. Punteggio Destinazione (Jaccard/Overlap simplificato)
            let destScore = 0;
            const normCandDest = cand.destination ? cand.destination.toLowerCase() : '';
            const normGtfsDest = tripHeadsign.toLowerCase();
            
            // Check parole comuni
            const candWords = normCandDest.split(/\s+/).filter(w => w.length > 2);
            const gtfsWords = normGtfsDest.split(/\s+/).filter(w => w.length > 2);
            
            let matches = 0;
            candWords.forEach(w => {
                if (normGtfsDest.includes(w)) matches++;
            });
            
            if (candWords.length > 0) {
                destScore = matches / candWords.length;
            } else if (normCandDest === normGtfsDest) {
                destScore = 1;
            }

            // 3. Score Totale
            // Se il tempo è valido, combiniamo. Se no (es. timeScore < 0), penalizza forte.
            let totalScore = 0;
            if (timeScore >= 0) {
                totalScore = (timeScore * TIME_WEIGHT) + (destScore * DEST_WEIGHT);
            } else {
                totalScore = -1;
            }

            if (totalScore > bestScore) {
                bestScore = totalScore;
                bestMatch = { candidate: cand, score: totalScore, candSec, secToTime: secToTime(candSec) };
            }
        });

        /* console.log('TripToMatch:', { tripHeadsign, lineName });
        console.log('Best match:', bestMatch);
        console.log('Candidates:', candidates);
        console.log('Passages:', passages);
        console.log(''); */

        // Soglia minima di accettabilità per il match
        if (bestMatch && bestMatch.score >= 0.3) {
            return {
                status: bestMatch.candidate.real ? 'REALTIME' : 'SCHEDULED_API_FLAG',
                isReal: bestMatch.candidate.real,
                rtTime: formatSecToTime(bestMatch.candSec), // Converti sec back to HH:MM:SS
                vehicle: bestMatch.candidate.vehicle,
                operator: bestMatch.candidate.operator,
                debugScore: bestMatch.score
            };
        }

        return { status: 'SCHEDULED_NO_DATA', isReal: false };
    }

    function formatSecToTime(sec) {
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = sec % 60;
        return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
    }

    /**
     * Crea un'icona Leaflet per il bus (Badge circolare)
     */
    function makeBusIcon(lineName, color, status) {
        let typeClass = '';
        if (status === 'SCHEDULED_NO_DATA') typeClass = ' scheduled';
        else if (status === 'SCHEDULED_API_FLAG') typeClass = ' scheduled-api';
        else typeClass = ' realtime';

        const markerColor = status === 'SCHEDULED_NO_DATA' || status === 'SCHEDULED_API_FLAG'
            ? '#999999'
            : normalizeHexColor(color, getColor(lineName));
        const textColor = getContrastTextColor(markerColor);
        const markerClass = `bus-marker-${lineName.replace(/[^a-zA-Z0-9_-]+/g, '-')}`;

        // Data attribute for content in mini mode
        return L.divIcon({
            className: `bus-div-icon ${markerClass}`,
            html: `<div class="bus-icon${typeClass}" style="background-color:${markerColor};color:${textColor}" data-line="${escapeHtml(lineName)}">${escapeHtml(lineName)}</div>`,
            iconSize: [30, 30],
            iconAnchor: [15, 15],
            popupAnchor: [0, -15]
        });
    }

    function showUserPosition() {
        if (!navigator.geolocation) {
            counterText.textContent = actvT('js.live.noDevicePos','Posizione del dispositivo non disponibile');
            return;
        }
        spinnerEl.classList.remove('hidden');
        counterText.textContent = actvT('js.live.searchPos','Ricerca della tua posizione in corso…');
        navigator.geolocation.getCurrentPosition(position => {
            const lat = Number(position.coords.latitude), lng = Number(position.coords.longitude);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
            if (!userPositionMarker) {
                userPositionMarker = L.marker([lat, lng], {
                    icon: L.divIcon({ className: '', html: '<div class="user-position-marker"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }),
                    zIndexOffset: 1500
                }).bindPopup(actvT('js.home.myPos','La tua posizione')).addTo(map);
            } else userPositionMarker.setLatLng([lat, lng]);
            const accuracy = Number(position.coords.accuracy);
            if (Number.isFinite(accuracy)) {
                if (!userAccuracyCircle) userAccuracyCircle = L.circle([lat, lng], { radius: accuracy, color: '#1769e0', weight: 1, fillOpacity: .1 }).addTo(map);
                else userAccuracyCircle.setLatLng([lat, lng]).setRadius(accuracy);
            }
            map.setView([lat, lng], Math.max(map.getZoom(), 15));
            spinnerEl.classList.add('hidden');
            counterText.textContent = actvT('js.live.posFound','Posizione trovata');
        }, error => {
            spinnerEl.classList.add('hidden');
            counterText.textContent = error.code === 1 ? actvT('js.live.noPerm','Permesso posizione non concesso') : actvT('js.live.noPos','Posizione non disponibile');
        }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 10000 });
    }

    function navigationLineName(vehicle) {
        return String(vehicle.route_short_name || vehicle.route_id || 'N/D').replace(/_(?:UN|EN|US|UM)$/i, '');
    }

    async function loadNavigationColors() {
        if (navigationColorsPromise) return navigationColorsPromise;
        navigationColorsPromise = fetch('/api/navigation/lines', { cache: 'no-store' })
            .then(response => response.ok ? response.json() : [])
            .then(routes => (Array.isArray(routes) ? routes : []).forEach(route => {
                const color = String(route.route_color || route.color || '').replace(/^#?/, '#');
                if (!/^#[0-9a-f]{6}$/i.test(color)) return;
                if (route.id) navigationColors.set(String(route.id), color);
                if (route.short_name) navigationColors.set(String(route.short_name), color);
            }))
            .catch(() => {});
        return navigationColorsPromise;
    }

    function makeNavigationIcon(lineName, color) {
        const markerColor = normalizeHexColor(color, '#5B5B5B');
        const textColor = getContrastTextColor(markerColor);
        return L.divIcon({
            className: 'bus-div-icon navigation-marker',
            html: `<div class="bus-icon navigation" style="background-color:${markerColor};color:${textColor}" data-line="${escapeHtml(lineName)}">${escapeHtml(lineName)}<span class="navigation-symbol" aria-hidden="true">⛴</span></div>`,
            iconSize: [30, 30],
            iconAnchor: [15, 15],
            popupAnchor: [0, -15]
        });
    }

    /**
     * Crea il contenuto popup per un bus
     */
    function makePopup(bus, pos, delayInfo) {
        const nextTime = pos.nextTime ? pos.nextTime.substring(0, 5) : '';
        
        let rtStatus = `<span style="color:#999">${actvT('js.live.schedNoData','○ Programmato (Dati non disp.)')}</span>`;
        if (delayInfo?.status === 'REALTIME') {
            rtStatus = `<span style="color:#009E61">${actvT('js.live.estRt','Posizione stimata da previsioni realtime')}</span>`;
        } else if (delayInfo?.status === 'SCHEDULED_API_FLAG') {
            // rtStatus = `<span style="color:#FF9800">${actvT('js.live.schedNoGpsW','⚠️ Programmato (No GPS)')}</span>`;
             rtStatus = `<span style="color:#757575">${actvT('js.live.schedNoGps','○ Programmato (No GPS)')}</span>`;
        }
        
        let delayHtml = '';
        if (delayInfo?.delaySec) {
            const mins = Math.round(delayInfo.delaySec / 60);
            const color = mins > 0 ? '#E30613' : '#009E61';
            delayHtml = `<div class="bus-popup-time" style="color:${color};font-weight:700">${mins > 0 ? '+' : ''}${mins} ${actvT('js.live.minDelay','min ritardo')}</div>`;
        }

        let nextStop_noCapolinea = pos.nextStop.replace(actvT('js.live.terminus',' (capolinea)'), '');
        
        let params = new URLSearchParams({ id: pos.nextStopId, name: nextStop_noCapolinea });
        
        return `
            <div class="bus-popup">
                <div class="bus-popup-line">Linea ${bus.route_short_name}</div>
                <div class="bus-popup-direction">→ ${bus.trip_headsign}</div>
                <div style="font-size:10px;margin-bottom:8px">${rtStatus}</div>
                ${pos.nextStop
                    ? `<a href="${typeof actvStopUrl === 'function' ? actvStopUrl(nextStop_noCapolinea) : `/aut/stops/stop?${params}`}" class="bus-popup-next">Prossima: ${pos.nextStop}</a>`
                    : ''
                }
                ${nextTime ? `<div class="bus-popup-time">${actvT('js.live.schedTime','Orario previsto: ')}${nextTime}</div>` : ''}
                ${delayHtml}
                <div class="bus-popup-time" style="margin-top:8px;opacity:0.6;font-size:9px">
                    Trip: ${bus.trip_id}
                    ${delayInfo?.vehicle ? `<br>${actvT('js.live.vehicle','Veicolo: ')}${delayInfo.vehicle}` : ''}
                </div>
            </div>
        `;
    }

    function realtimePopup(vehicle, lineName) {
        const position = vehicle.vehicle_position || {};
        const headsign = vehicle.trip_headsign || vehicle.route_long_name || actvT('js.live.noDest','Destinazione non disponibile');
        return `<div class="bus-popup">
            <div class="bus-popup-line">Linea ${escapeHtml(lineName)}</div>
            <div class="bus-popup-direction">→ ${escapeHtml(headsign)}</div>
            <div class="bus-popup-position">Posizione: ${Number(position.lat).toFixed(5)}, ${Number(position.lon).toFixed(5)}</div>
            <div class="bus-popup-time">Trip: ${escapeHtml(vehicle.trip_id || actvT('js.live.na','non disponibile'))}</div>
            <div>${vehicle.route_guess ? actvT('js.live.estLine','Linea stimata · ') : ''}${escapeHtml(positionAgeLabel(vehicle))}</div>
            <div class="bus-popup-hint">Click: mostra percorso · doppio click: dettagli corsa</div>
        </div>`;
    }

    function normalizeHexColor(value, fallback = '#000000') {
        let color = String(value || '').trim().replace(/^#/, '');
        if (/^[0-9a-f]{3}$/i.test(color)) color = color.split('').map(part => part + part).join('');
        return /^[0-9a-f]{6}$/i.test(color) ? `#${color.toUpperCase()}` : fallback;
    }

    function getContrastTextColor(background) {
        const color = normalizeHexColor(background);
        const channels = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16) / 255);
        const luminance = channels.map(channel => channel <= 0.03928
            ? channel / 12.92
            : ((channel + 0.055) / 1.055) ** 2.4);
        const relativeLuminance = (0.2126 * luminance[0]) + (0.7152 * luminance[1]) + (0.0722 * luminance[2]);
        const whiteContrast = 1.05 / (relativeLuminance + 0.05);
        const blackContrast = (relativeLuminance + 0.05) / 0.05;
        return whiteContrast >= blackContrast ? '#FFFFFF' : '#000000';
    }

    function shapeGeometry(entry) {
        const geometry = Array.isArray(entry?.shape) && entry.shape.length > 1
            ? entry.shape
            : Array.isArray(entry?.path) ? entry.path : [];
        const points = geometry
            .map(point => ({ lat: Number(point?.lat), lng: Number(point?.lng) }))
            .filter(point => Number.isFinite(point.lat) && Number.isFinite(point.lng));
        return points.length > 1 ? (globalThis.ACTVVehicleMotion?.cleanRoute?.(points) || points) : [];
    }

    async function fetchShapeEntries(url) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
            const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const payload = await response.json();
            return Array.isArray(payload) ? payload : Array.isArray(payload?.shapes) ? payload.shapes : [];
        } finally {
            clearTimeout(timeout);
        }
    }

    async function fetchShapeGeometry(url, tripId) {
        const entries = await fetchShapeEntries(url);
        return shapeGeometry(entries.find(entry => String(entry?.trip_id || '') === tripId));
    }

    let loadingBusShapes = false;
    async function loadRealtimeBusShapes() {
        if (loadingBusShapes) return;
        const byTrip = new Map();
        const now = Date.now();
        busMarkers.forEach((item, id) => {
            const trip = String(item.busData.trip_id || '');
            if (!trip || item.shape?.length > 1 || item.shapeRetryAt > now) return;
            item.shapeRetryAt = now + 60_000;
            if (!byTrip.has(trip)) byTrip.set(trip, []);
            byTrip.get(trip).push({ id, item });
        });
        if (!byTrip.size) return;
        loadingBusShapes = true;
        try {
            const trips = [...byTrip.keys()];
            for (let i = 0; i < trips.length && serviceMode !== 'navigation'; i += 20) {
                const batch = trips.slice(i, i + 20);
                const params = new URLSearchParams({ tripIds: batch.join(','), service: 'automobilistico', snap: '0' });
                for (const cached of [false, true]) {
                    if (cached) {
                        const missing = batch.filter(trip => byTrip.has(trip));
                        if (!missing.length) break;
                        params.set('tripIds', missing.join(','));
                        params.set('cache', '1');
                    }
                    const entries = await fetchShapeEntries(`/api/lines-shapes?${params}`).catch(() => []);
                    for (const entry of entries) {
                        // La lista delle fermate non descrive la strada.
                        if (!Array.isArray(entry?.shape) || entry.shape.length < 2) continue;
                        const trip = String(entry.trip_id);
                        const geometry = shapeGeometry(entry);
                        if (geometry.length < 2) continue;
                        for (const { id, item } of byTrip.get(trip) || []) {
                            if (busMarkers.get(id) === item && String(item.busData.trip_id || '') === trip) {
                                item.shape = geometry;
                            }
                        }
                        byTrip.delete(trip);
                    }
                }
            }
        } finally {
            loadingBusShapes = false;
        }
    }

    async function showBusShape(id, item) {
        if (!item?.busData?.trip_id) return;
        if (selectedShapeTripId && selectedShapeTripId !== id) {
            const previous = busMarkers.get(selectedShapeTripId);
            if (previous?.polyline) { map.removeLayer(previous.polyline); previous.polyline = null; }
        }
        selectedShapeTripId = id;
        if (item.polyline) {
            if (!map.hasLayer(item.polyline)) item.polyline.addTo(map);
            return;
        }
        if (Array.isArray(item.shape) && item.shape.length > 1) {
            item.polyline = L.polyline(item.shape.map(point => [Number(point.lat), Number(point.lng)]), {
                color: getColor(item.busData.route_short_name || ''), weight: 5, opacity: .78
            }).addTo(map);
            return;
        }
        if (item.shapeRequest) return item.shapeRequest;

        const tripId = String(item.busData.trip_id);
        const lineName = String(item.busData.route_short_name || '').replace(/_(?:UN|EN|US|UM|UL|ES)$/i, '');
        const tripParams = new URLSearchParams({ tripId, service: 'automobilistico' });
        const urls = [`/api/lines-shapes?${tripParams.toString()}`, `/api/lines-shapes?${tripParams.toString()}&cache=1`];
        if (lineName) {
            const lineParams = new URLSearchParams({ line: lineName, service: 'automobilistico', cache: '1' });
            urls.push(`/api/lines-shapes?${lineParams.toString()}`);
        }

        item.shapeRequest = (async () => {
            for (const url of urls) {
                try {
                    const geometry = await fetchShapeGeometry(url, tripId);
                    if (geometry.length < 2) continue;
                    if (selectedShapeTripId !== id || busMarkers.get(id) !== item || String(item.busData.trip_id) !== tripId) return;
                    item.polyline = L.polyline(geometry.map(point => [point.lat, point.lng]), {
                        color: getColor(item.busData.route_short_name || ''), weight: 5, opacity: .78
                    }).addTo(map);
                    return;
                } catch (error) {
                    console.warn('[live-map] shape non disponibile', { url, error: error.message });
                }
            }
            console.warn('[live-map] nessuna geometria trovata', { tripId, lineName });
        })();
        try {
            await item.shapeRequest;
        } finally {
            item.shapeRequest = null;
        }
    }

    function openBusDetails(id, item) {
        const bus = item?.busData || {};
        const position = bus.vehicle_position || item?.currentPos || {};
        const headsign = bus.trip_headsign || bus.route_long_name || actvT('js.live.noDest','Destinazione non disponibile');
        const detailsUrl = bus.trip_id ? `/trip-details?tripId=${encodeURIComponent(bus.trip_id)}` : '#';
        busDetailsContent.innerHTML = `
            <h2 class="bus-details-title">Linea ${escapeHtml(bus.route_short_name || bus.route_id || 'N/D')}</h2>
            <div class="bus-details-destination">→ ${escapeHtml(headsign)}</div>
            <dl class="bus-details-grid">
                <dt>Trip ID</dt><dd>${escapeHtml(bus.trip_id || actvT('js.live.naCap','Non disponibile'))}</dd>
                <dt>Route ID</dt><dd>${escapeHtml(bus.route_id || actvT('js.live.naCap','Non disponibile'))}</dd>
                <dt>Stato</dt><dd>${escapeHtml(item?.status === 'REALTIME' ? actvT('js.live.gps','Posizione GPS') + (bus.route_guess ? actvT('js.live.estLine2',' · linea stimata') : '') : actvT('js.live.estPos','Posizione stimata'))}</dd>
                <dt>Coordinate</dt><dd>${Number(position.lat).toFixed(5)}, ${Number(position.lon ?? position.lng).toFixed(5)}</dd>
                ${item?.currentPos?.nextStop ? `<dt>${actvT('js.live.nextStop','Prossima fermata')}</dt><dd>${escapeHtml(item.currentPos.nextStop)}</dd>` : ''}
            </dl>
            <div class="bus-details-actions"><a href="${detailsUrl}">Apri dettaglio corsa</a></div>`;
        busDetailsPanel.classList.remove('hidden');
        void showBusShape(id, item);
    }

    function bindBusInteractions(id, item) {
        item.marker.on('click', () => void showBusShape(id, item));
        item.marker.on('dblclick', event => {
            if (event.originalEvent) L.DomEvent.stop(event.originalEvent);
            openBusDetails(id, item);
        });
    }

    // ── Filtro ─────────────────────────────────────────────────

    function filterBuses(buses, query) {
        return buses.filter(bus => matchesVehicleFilter(bus, query, new URLSearchParams(window.location.search), searchFields));
    }

    // ── Pool di fetch e Caricamento ───────────────────────────

    async function loadNavigationVehicles() {
        const version = ++navigationLoadVersion;
        window.ACTVPerf?.mark('navigation-load-start');
        if (serviceMode === 'automobilistico') { clearNavigationMarkers(); return; }
        try {
            await loadNavigationColors();
            const response = await fetch('/api/navigation/vehicles', { cache: 'no-store' });
            if (!response.ok) throw new Error(actvT('js.live.noNav','Posizioni navigazione non disponibili'));
            const vehicles = await response.json();
            if (version !== navigationLoadVersion) return;
            if (serviceMode === 'automobilistico') { clearNavigationMarkers(); return; }
            const active = new Set();
            const query = filterInput.value.trim().toLowerCase();
            const nowSec = Date.now() / 1000;
            const isUsable = vehicle => validVehiclePosition(vehicle)
                || (vehicle.stale && validVehiclePosition({ ...vehicle, position_timestamp: null })
                    && (vehicle.position_timestamp == null || nowSec - vehicle.position_timestamp <= 900));
            (Array.isArray(vehicles) ? vehicles : []).forEach(vehicle => {
                const position = vehicle.vehicle_position;
                const rawLine = String(vehicle.route_short_name || vehicle.route_id || '');
                const id = vehicleKey(vehicle);
                if (!id) return;
                if (!isUsable(vehicle)) return;
                if (!rawLine && ndHidden) return;
                if (!matchesVehicleFilter(vehicle, query, new URLSearchParams(window.location.search), searchFields)) return;
                active.add(id);
                const lineName = navigationLineName(vehicle);
                const color = navigationColors.get(String(vehicle.route_id || '')) || navigationColors.get(lineName) || '#5B5B5B';
                const icon = makeNavigationIcon(lineName, color);
                const target = [Number(position.lat), Number(position.lon)];
                const popup = `<strong>⛴ Navigazione ${escapeHtml(lineName)}</strong><br>Trip ${escapeHtml(vehicle.trip_id || '-')}<br>${escapeHtml(positionAgeLabel(vehicle))}<br>${vehicle.status === 'cancelled' ? actvT('js.rr.cancelled','Corsa cancellata') : vehicle.status === 'delayed' ? `Ritardo: ${Math.round((vehicle.delay_seconds || 0) / 60)} min` : actvT('js.live.scheduled','Programmata')}`;
                const old = navigationMarkers.get(id);
                if (old) {
                    moveVehicleMarker(old, target, cycleMotionDeadline(), null, false);
                    old.setIcon?.(icon);
                    old.setPopupContent?.(popup);
                } else {
                    const marker = L.marker(target, { icon }).bindPopup(popup).addTo(map);
                    navigationMarkers.set(id, marker);
                }
            });
            navigationMarkers.forEach((marker, id) => { if (!active.has(id)) { vehicleMotion.cancel(marker); map.removeLayer(marker); navigationMarkers.delete(id); } });
            window.ACTVPerf?.mark('navigation-load-end', { vehicles: navigationMarkers.size });
        } catch (error) {
            if (version !== navigationLoadVersion) return;
            clearNavigationMarkers();
            console.warn('Veicoli Navigazione non disponibili:', error);
        }
    }
    async function parallelPool(tasks, concurrency, signal) {
        let idx = 0;
        async function worker() {
            while (idx < tasks.length) {
                if (signal && signal.aborted) return;
                const i = idx++;
                try { await tasks[i](); } catch (e) { }
            }
        }
        const workers = [];
        for (let w = 0; w < Math.min(concurrency, tasks.length); w++) {
            workers.push(worker());
        }
        await Promise.all(workers);
    }

    async function loadRealtimeBusVehicles(signal) {
        window.ACTVPerf?.mark('realtime-bus-load-start');
        // Errori transitori di rete/API sono frequenti: riprova due volte
        // prima di degradare tutta la mappa sulle posizioni stimate.
        let payload = null;
        for (let attempt = 0; attempt < 3 && !signal.aborted; attempt++) {
            try {
                const response = await fetch('/api/realtime/vehicles?service=automobilistico', { signal, cache: 'no-store' });
                if (response.ok) {
                    const data = await response.json();
                    if (data) payload = data;
                    // Anche un 200 con elenco vuoto puo' essere un vuoto di
                    // feed momentaneo: riprova prima di stimare tutto.
                    if (Array.isArray(payload?.vehicles) && payload.vehicles.length) break;
                }
            } catch (error) {
                if (signal.aborted) throw error;
            }
            if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 1500));
        }
        if (!payload || !Array.isArray(payload.vehicles) || !payload.vehicles.length) return false;
        // Se il feed e' fermo, tutti i timestamp risultano obsoleti insieme:
        // le ultime posizioni reali restano piu' affidabili delle stime.
        const feedStalled = !payload.vehicles.some(vehicle => validVehiclePosition(vehicle));
        const nowSec = Date.now() / 1000;
        const isUsable = vehicle => validVehiclePosition(vehicle)
            || (feedStalled && validVehiclePosition({ ...vehicle, position_timestamp: null })
                && (vehicle.position_timestamp == null || nowSec - vehicle.position_timestamp <= 900));
        if (!payload.vehicles.some(isUsable)) return false;

        const query = filterInput.value.trim().toLowerCase();
        const active = new Set();
        let shown = 0;
        payload.vehicles.forEach(vehicle => {
            const position = vehicle.vehicle_position;
            if (!isUsable(vehicle)) return;
            const rawLine = String(vehicle.route_short_name || vehicle.route_id || '');
            // Posizioni senza identificativo realtime e senza corrispondenza
            // GTFS sono normalmente mezzi in deposito/parcheggio: non mostrare
            // un bollino N/D sulla mappa.
            if (!rawLine && !vehicle.route_guess && ndHidden) return;
            const lineName = (rawLine.replace(/_(?:UN|EN|US|UM|UL|ES)$/i, '') || 'N/D') + (vehicle.route_guess ? ' ?' : '');
            if (!matchesVehicleFilter(vehicle, query, new URLSearchParams(window.location.search), searchFields)) return;
            const id = vehicleKey(vehicle);
            if (!id) return;
            active.add(id); shown++;
            const routeColor = String(vehicle.route_color || '');
            const target = [Number(position.lat), Number(position.lon)];
            const deadline = cycleMotionDeadline();
            const icon = makeBusIcon(lineName, /^#[0-9a-f]{6}$/i.test(routeColor) ? routeColor : getColor(lineName), 'realtime');
            const popup = realtimePopup(vehicle, lineName);
            const tripId = String(vehicle.trip_id || '');
            let item = busMarkers.get(id);
            if (item) {
                const tripChanged = String(item.busData.trip_id || '') !== tripId;
                if (tripChanged) {
                    item.shape = null;
                    item.shapeRetryAt = 0;
                    if (item.polyline) map.removeLayer(item.polyline);
                    item.polyline = null;
                }
                const previous = item.currentPos;
                if (tripChanged || item.status !== 'REALTIME' || Number(previous?.lat) !== target[0] || Number(previous?.lon) !== target[1]) {
                    moveVehicleMarker(item.marker, target, deadline, item.shape);
                }
                item.marker.setIcon?.(icon);
                item.marker.setPopupContent?.(popup);
                item.currentPos = position;
                item.busData = vehicle;
                item.status = 'REALTIME';
            } else {
                const marker = L.marker(target, { icon }).bindPopup(popup).addTo(map);
                item = {
                    marker,
                    polyline: null,
                    shape: null,
                    currentPos: position,
                    busData: vehicle,
                    status: 'REALTIME'
                };
                busMarkers.set(id, item);
                bindBusInteractions(id, item);
            }
        });
        busMarkers.forEach((item, id) => {
            if (!active.has(id)) { removeBusMarkerEntry(item); busMarkers.delete(id); }
        });
        sidePanelList.innerHTML = '';
        sidePanel.classList.add('hidden');
        spinnerEl.classList.add('hidden');
        void loadRealtimeBusShapes();
        counterText.textContent = `${shown} bus realtime sulla mappa`;
        lastUpdateEl.textContent = `Dati ricevuti ${new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`;
        window.ACTVPerf?.mark('realtime-bus-load-end', { vehicles: shown });
        return true;
    }

    async function loadBuses() {
        window.ACTVPerf?.mark('bus-load-start', { service: serviceMode });
        if (serviceMode === 'navigation') { clearBusMarkers(); counterText.textContent = actvT('js.live.onlyNav','Solo navigazione'); spinnerEl.classList.add('hidden'); return; }
        if (abortCtrl) abortCtrl.abort();
        abortCtrl = new AbortController();
        const signal = abortCtrl.signal;

        spinnerEl.classList.remove('hidden');
        counterText.textContent = actvT('js.live.searching','Ricerca dei mezzi in servizio…');

        try {
            try {
                if (await loadRealtimeBusVehicles(signal)) return;
            } catch (error) {
                if (signal.aborted) throw error;
            }
            const res = await fetch('/api/gtfs-bnr', { signal });
            if (!res.ok) throw new Error(`BNR status ${res.status}`);
            const data = await res.json();

            const allBuses = data.buses || [];
            
            const buses = filterBuses(allBuses, filterInput.value);

            if (buses.length === 0) {
                // Pulisci tutto se nessun bus trovato
                busMarkers.forEach(removeBusMarkerEntry);
                busMarkers.clear();
                sidePanelList.innerHTML = '';
                sidePanel.classList.add('hidden');
                counterText.textContent = actvT('js.live.noBuses','Nessun bus trovato');
                spinnerEl.classList.add('hidden');
                return;
            }

            const nowSec = timeToSec(data.time);
            let loaded = 0;
            const total = buses.length;
            counterText.textContent = `Ricerca posizione bus: 0 / ${total}`;


            // Track non-RT trips to prune stale ones at the end
            const activeTripsInCycle = new Set();
            const positionedTrips = new Set();

            const tasks = buses.map(bus => async () => {
                if (signal.aborted) return;

                try {
                    const posRes = await fetch(`/api/bus-position?tripId=${encodeURIComponent(bus.trip_id)}`, { signal });
                    if (!posRes.ok) return;
                    const posData = await posRes.json();
                    if (signal.aborted) return;

                    const stops = posData.stops;
                    const shape = globalThis.ACTVVehicleMotion?.cleanRoute?.(posData.shape) || posData.shape;
                    
                    // pos = dove dovrebbe essere con 0 delay
                    let pos = interpolateWithShape(stops, shape, nowSec, 0, true);
                    if (!pos) {
                        if (busMarkers.has(bus.trip_id)) {
                            removeBusMarkerEntry(busMarkers.get(bus.trip_id));
                            busMarkers.delete(bus.trip_id);
                        }
                        return;
                    }

                    let delayInfo = { status: 'SCHEDULED_NO_DATA', isReal: false };
                    
                    if (pos.nextStopId) {
                        const gtfsStopSec = timeToSec(pos.nextTime);
                        // restituisce il findBestMatch (che fallisce perché pos.nextStopId non è il paramento corretto???)
                        const fetched = await getRealTimeDelay(
                            pos.nextStopId,
                            bus.route_short_name,
                            bus.trip_headsign,
                            gtfsStopSec,
                            signal
                        );
                        if (fetched) delayInfo = fetched;
                    }

                    if (delayInfo && delayInfo.rtTime) {
                        const gtfsTime = timeToSec(pos.nextTime);
                        const rtTime = timeToSec(delayInfo.rtTime);
                        let diff = rtTime - gtfsTime;
                        if (diff > 43200) diff -= 86400;
                        else if (diff < -43200) diff += 86400;
                        delayInfo.delaySec = diff;
                        pos = interpolateWithShape(stops, shape, nowSec, delayInfo.delaySec, true);
                        if (!pos) {
                            if (busMarkers.has(bus.trip_id)) {
                                removeBusMarkerEntry(busMarkers.get(bus.trip_id));
                                busMarkers.delete(bus.trip_id);
                            }
                            return;
                        }
                    }
                    
                    const isNonRt = (delayInfo.status === 'SCHEDULED_API_FLAG' || delayInfo.status === 'SCHEDULED_NO_DATA');
                    if (isNonRt) {
                        activeTripsInCycle.add(bus.trip_id);
                        let li = sidePanelList.querySelector(`[data-trip-id="${bus.trip_id}"]`);
                        if (!li) {
                            li = document.createElement('li');
                            li.className = 'nr-item';
                            li.dataset.tripId = bus.trip_id;
                            sidePanelList.appendChild(li);
                        }
                        const label = (delayInfo.status === 'SCHEDULED_API_FLAG') ? 'No GPS' : 'No dati';
                        li.innerHTML = `
                            <span class="nr-badge">${bus.route_short_name}</span>
                            <div class="nr-content">
                                <span>${bus.trip_headsign}</span>
                                <span style="font-size:9px;color:#999">${label}</span>
                            </div>
                        `;
                        li.onclick = () => {
                            if (busMarkers.has(bus.trip_id)) {
                                const m = busMarkers.get(bus.trip_id).marker;
                                map.setView(m.getLatLng(), 16);
                                m.openPopup();
                            }
                        };
                    } else {
                        // Remove if it was non-RT but now is RT
                        const li = sidePanelList.querySelector(`[data-trip-id="${bus.trip_id}"]`);
                        if (li) li.remove();
                    }

                    const color = getColor(bus.route_short_name);
                    const status = 'SCHEDULED_NO_DATA';
                    const icon = makeBusIcon(bus.route_short_name, color, status);

                    const target = [pos.lat, pos.lng];
                    const deadline = cycleMotionDeadline();
                    const popup = makePopup(bus, pos, delayInfo);
                    let item = busMarkers.get(bus.trip_id);
                    if (item) {
                        moveVehicleMarker(item.marker, target, deadline, shape);
                        item.marker.setIcon?.(icon);
                        item.marker.setPopupContent?.(popup);
                        item.shape = shape;
                        item.currentPos = pos;
                        item.busData = bus;
                        item.status = 'ESTIMATED';
                    } else {
                        const marker = L.marker(target, { icon }).bindPopup(popup).addTo(map);
                        item = {
                            marker,
                            polyline: null,
                            shape,
                            currentPos: pos,
                            busData: bus,
                            status: 'ESTIMATED'
                        };
                        busMarkers.set(bus.trip_id, item);
                        bindBusInteractions(bus.trip_id, item);
                    }
                    positionedTrips.add(bus.trip_id);
                } catch (e) { }

                loaded++;
                counterText.textContent = `Ricerca posizione bus: ${loaded} / ${total}`;
            });

            await parallelPool(tasks, MAX_CONCURRENT, signal);

            // Prune stale side panel items (buses no longer in service)
            Array.from(sidePanelList.children).forEach(li => {
                if (!activeTripsInCycle.has(li.dataset.tripId)) {
                    li.remove();
                }
            });

            const finalNonRtCount = sidePanelList.children.length;
            if (finalNonRtCount > 0) {
                sidePanel.classList.remove('hidden');
                sidePanel.querySelector('.nr-header span:first-child').textContent = `${finalNonRtCount} bus non monitorati`;
            } else {
                sidePanel.classList.add('hidden');
            }

            // Rimuovi i bus non più in servizio
            for (let [tripId, b] of busMarkers.entries()) {
                if (!positionedTrips.has(tripId)) {
                    removeBusMarkerEntry(b);
                    busMarkers.delete(tripId);
                }
            }

            spinnerEl.classList.add('hidden');
            counterText.textContent = `${actvT('js.live.estCount','{n} bus con posizione stimata',{n:busMarkers.size})}`;
            lastUpdateEl.textContent = `Dati ricevuti ${new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`;
            window.ACTVPerf?.mark('bus-load-end', { markers: busMarkers.size, nonRealtime: finalNonRtCount });

        } catch (e) {
            if (e.name !== 'AbortError') {
                busMarkers.forEach(removeBusMarkerEntry);
                busMarkers.clear();
                spinnerEl.classList.add('hidden');
                counterText.textContent = actvT('js.live.loadErr','Errore di caricamento');
            }
        }
    }

    // Se i marker si sovrappongono, separa le icone in pixel. Le coordinate
    // del bus e il percorso dell'animazione restano quelli del veicolo.
    function updateMarkerSizes() {
        const iconsByPosition = new Map();
        const overview = map.getZoom?.() < 15;
        busMarkers.forEach(({ marker }) => {
            const icon = marker.getElement()?.querySelector('.bus-icon');
            if (!icon) return;
            icon.style.translate = '';
            const point = marker.getLatLng();
            if (!overview || !map.getBounds().contains(point)) return;
            const pixel = map.latLngToLayerPoint(point);
            const key = `${Math.round(pixel.x / 16)},${Math.round(pixel.y / 16)}`;
            if (!iconsByPosition.has(key)) iconsByPosition.set(key, []);
            iconsByPosition.get(key).push(icon);
        });
        iconsByPosition.forEach(icons => {
            if (icons.length < 2) return;
            const radius = Math.max(19, icons.length * 5);
            icons.forEach((icon, index) => {
                const angle = 2 * Math.PI * index / icons.length;
                icon.style.translate = `${Math.round(radius * Math.cos(angle))}px ${Math.round(radius * Math.sin(angle))}px`;
            });
        });
    }
});


if (typeof module !== 'undefined' && module.exports) {
    module.exports = { timeToSec, interpolateWithShape, vehicleKey, validVehiclePosition, matchesVehicleFilter };
}
})();
