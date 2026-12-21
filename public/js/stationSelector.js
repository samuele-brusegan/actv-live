/**
 * Logica per la selezione di una fermata o di un indirizzo.
 * Gestisce la ricerca locale, i preferiti, la cronologia e i suggerimenti geografici.
 */

let selectedStop = null;
const urlParams = new URLSearchParams(window.location.search);
const selectionType = urlParams.get('type') ?? 'origin'; // 'origin' o 'destination'

const browsingStops = window.location.pathname?.replace(/\/$/, '') === '/stopList';
let allStops = [];
let nearby = null;
const zoneOf = stop => stop.name.trim().split(/\s+/)[0].toLocaleLowerCase('it').replace(/^./, c => c.toUpperCase());
function initStopTools() {
    const zone = document.getElementById('stop-zone');
    const near = document.getElementById('stop-near');
    const status = document.getElementById('stop-status');
    for (const name of [...new Set(allStops.map(zoneOf))].sort((a,b) => a.localeCompare(b,'it'))) {
        zone.add(new Option(name,name));
    }
    zone.onchange = filterStops;
    near.onclick = () => {
        if (nearby) {
            nearby = null;
            near.setAttribute('aria-pressed','false');
            filterStops();
            return;
        }
        near.disabled = true;
        status.textContent = actvT('flow.locating','Cerco la posizione…');
        const fail = () => {
            near.disabled = false;
            status.textContent = actvT('flow.noLocation','Posizione non disponibile. Controlla i permessi.');
        };
        if (!navigator.geolocation) return fail();
        navigator.geolocation.getCurrentPosition(({coords}) => {
            near.disabled = false;
            status.textContent = '';
            nearby = coords;
            near.setAttribute('aria-pressed','true');
            filterStops();
        }, fail, {timeout: 10000, maximumAge: 60000});
    };
    filterStops();
}
let addressResults = [];
let debounceTimer;
let addressAbortController = null;
const geocodeCache = new Map();

/**
 * Caricamento e Dati
 */

/** Carica l'elenco completo delle fermate dall'API */
async function loadStops() {
    // Le liste locali non devono dipendere dalla rete: mostrale subito.
    renderFavorites();
    renderRecent();
    try {
        const response = await fetch('/api/stops?lines=1', { cache: 'no-store' });
        if (!response.ok) throw new Error(actvT('js.sel.noCatalog','Catalogo locale non disponibile'));
        const responseText = await response.text();
        let data;
        try {
            data = JSON.parse(responseText);
        } catch (parseError) {
            throw new Error('Catalogo locale non valido');
        }
        const localStops = Array.isArray(data) ? data : Object.values(data || {});
        const validLocalStops = localStops.filter(stop => stop && typeof stop.stop_name === 'string');
        let sourceStops = validLocalStops;
        // Endpoint separato: evita di perdere le fermate acquee se un
        // reverse-proxy o una vecchia cache restituisce solo gli autobus.
        try {
            const waterResponse = await fetch('/api/navigation/stops', { cache: 'no-store' });
            if (waterResponse.ok) {
                const waterStops = await waterResponse.json();
                if (Array.isArray(waterStops)) sourceStops = sourceStops.concat(waterStops);
            }
        } catch (waterError) {
            console.warn('Catalogo Navigazione non disponibile:', waterError);
        }
        if (!sourceStops.length) sourceStops = await fetchExternalStops();
        if (!sourceStops.length) throw new Error('Catalogo vuoto');

        // Mappa per raggruppare fermate con lo stesso nome
        const stopsMap = new Map();

        sourceStops.forEach(stop => {
            const normalizedName = String(stop.stop_name).trim().toLowerCase().replace(/\s+/g, ' ');
            const cleanName = stop.stop_name.trim();

            const stopId = stop.stop_id || stop.id;
            if (!stopId) return;

            if (stopsMap.has(normalizedName)) {
                Object.assign(stopsMap.get(normalizedName).lineTags,stop.lineTags);
                for (const line of stop.lines || []) stopsMap.get(normalizedName).lines.add(line);
                if (!stopsMap.get(normalizedName).ids.includes(stopId)) stopsMap.get(normalizedName).ids.push(stopId);
                const service = stop.service || 'automobilistico';
                if (!stopsMap.get(normalizedName).services.includes(service)) stopsMap.get(normalizedName).services.push(service);
            } else {
                stopsMap.set(normalizedName, {
                    lineTags: {...stop.lineTags},
                    lines: new Set(stop.lines || []),
                    ids: [stopId],
                    name: cleanName,
                    lat: stop.stop_lat,
                    lng: stop.stop_lon,
                    services: [stop.service || 'automobilistico']
                });
            }
        });

        // Converte la mappa in array
        allStops = Array.from(stopsMap.values()).map(stop => ({
            id: stop.ids[0],
            ids: stop.ids,
            services: stop.services,
            service: stop.services[0],
            lineTags: stop.lineTags,
            lines: [...stop.lines],
            name: stop.name,
            lat: stop.lat,
            lng: stop.lng,
            type: 'stop'
        }));

        const allStopsSection = document.getElementById('all-stops-section');
        if (allStopsSection) allStopsSection.style.display = allStops.length ? 'block' : 'none';
        initStopTools();
    } catch (error) {
        console.error('Errore nel caricamento delle fermate:', error);
        try {
            const fallbackStops = await fetchExternalStops();
            if (!fallbackStops.length) throw new Error('Catalogo vuoto');
            if (fallbackStops.length) {
                allStops = fallbackStops.map(s => ({...s,lat:s.stop_lat,lng:s.stop_lon}));
                const allStopsSection = document.getElementById('all-stops-section');
                if (allStopsSection) allStopsSection.style.display = 'block';
                initStopTools();
            }
        } catch (fallbackError) {
            document.getElementById('stop-status').textContent = actvT('js.tf.noStops','Fermate non disponibili');
            console.error('Fallback fermate non disponibile:', fallbackError);
        }
    }
}

async function fetchExternalStops() {
    const response = await fetch('https://oraritemporeale.actv.it/aut/backend/page/stops', { cache: 'no-store' });
    if (!response.ok) throw new Error('Catalogo ACTV non disponibile');
    const data = await response.json();
    return (Array.isArray(data) ? data : []).map(stop => {
        const rawDescription = String(stop.description || stop.name || '');
        const ids = [...rawDescription.matchAll(/\[(\d+)\]/g)].map(match => match[1]);
        const fallbackId = String(stop.name || '').replace(/-web-aut|-web/g, '').split('-')[0];
        const name = rawDescription.replace(/\[\d+\]/g, '').trim();
        return {
            id: ids[0] || fallbackId,
            ids: ids.length ? ids : [fallbackId],
            name: name || `${actvT('js.stop.stop','Fermata')} ${fallbackId}`,
            stop_name: name || `${actvT('js.stop.stop','Fermata')} ${fallbackId}`,
            stop_lat: Number(stop.latitude),
            stop_lon: Number(stop.longitude),
            type: 'stop',
            services: stop.services || ['automobilistico']
        };
    }).filter(stop => stop.name && Number.isFinite(stop.stop_lat) && Number.isFinite(stop.stop_lon));
}

/**
 * Rendering Liste
 */

function renderFavorites() {
    const favorites = readStoredArray('favorite_stops').filter(s => s?.name && (!browsingStops || s.type !== 'address'));
    const container = document.getElementById('favorites-list');
    if (!container) return;

    container.innerHTML = favorites.map(stop => createStopCardHTML(stop, true)).join('');
    const section = document.getElementById('favorites-section');
    if (section) section.style.display = favorites.length ? 'block' : 'none';
}

function renderRecent() {
    const recent = readStoredArray('recent_stops').filter(s => s && (!browsingStops || s.type !== 'address'));
    const container = document.getElementById('recent-list');
    if (!container) return;

    container.innerHTML = recent.slice(0, 5).map(stop => createStopCardHTML(stop, false)).join('');
    const section = document.getElementById('recent-section');
    if (section) section.style.display = recent.length ? 'block' : 'none';
}

function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Genera l'HTML per una card fermata o indirizzo */
function createStopCardHTML(stop, isFavorite) {
    if (!stop) return '';

    const address = stop.type === 'address';
    const name = address ? stop.parsedName || stop.name : stop.name.replace(/web-aut|web/g,'').trim();
    const services = (stop.services || [stop.service]).map(s => s === 'navigation' ? actvT('ui.vaporetti','Vaporetti') : 'Bus');
    const lines = (Array.isArray(stop.lines) ? stop.lines : []).map(line => line?.alias || line).slice(0,6).join(', ');
    const badges = !address && lines && stop.service !== 'navigation' ? stopLineTags(stop,6) : '';
    const meta = address ? [actvT('js.sel.address','Indirizzo'),stop.locality] :
        [services.join(' + ') + (lines && !badges ? ' ' + lines : ''), (stop.ids || [stop.id]).join(' · '), stop.meters != null ? stop.meters + ' m' : ''];
    const handler = address ? 'handleAddressSelection' : 'handleStopSelection';
    return '<button type="button" class="stop-card" data-stop="' + escapeHtml(JSON.stringify(stop)) +
        '" onclick="' + handler + '(JSON.parse(this.dataset.stop),this)">' +
        (address ? '📍' : isFavorite ? '★' : '') + '<div class="stop-content"><div class="stop-name">' +
        escapeHtml(name) + '</div>' + badges + '<div class="stop-meta">' + escapeHtml(meta.filter(Boolean).join(' · ')) +
        '</div></div></button>';
}

/**
 * Gestione Selezione
 */

function handleStopSelection(stop, element) {
    if (browsingStops) {
        addToRecent(stop);
        location.assign(actvStopUrl(stop.name));
        return;
    }
    selectedStop = { ...stop, type: 'stop' };
    updateActiveUI(element);
    addToRecent(selectedStop);
}

function handleAddressSelection(address, element) {
    selectedStop = { ...address, type: 'address' };
    updateActiveUI(element);
    addToRecent(selectedStop);
}

/** Evidenzia visivamente l'elemento selezionato */
function updateActiveUI(element) {
    document.querySelectorAll('.stop-card').forEach(card => {
        card.classList.remove('selected');
        card.style.background = ''; // Reset inline styles if any
    });

    if (element) {
        element.classList.add('selected');
    }
}

/** Aggiunge una fermata alla cronologia locale */
function addToRecent(stop) {
    if (!stop) return;
    let recent = readStoredArray('recent_stops').filter(Boolean);

    // Rimuove eventuali duplicati
    recent = recent.filter(s => {
        if (stop.type === 'address') return s.name !== stop.name;
        return s.id !== stop.id;
    });

    recent.unshift(stop);
    recent = recent.slice(0, 10); // Tiene solo le ultime 10
    localStorage.setItem('recent_stops', JSON.stringify(recent));
}

/** Conferma la scelta e torna al cercapercorsi */
function confirmSelection() {
    if (!selectedStop) {
        if (window.actvAlert) actvAlert(actvT('js.sel.pick','Seleziona una fermata o un indirizzo prima di continuare.'), actvT('js.sel.notSel','Fermata non selezionata'));
        return;
    }

    localStorage.setItem(`route_${selectionType}`, JSON.stringify(selectedStop));
    if (window.parent !== window) {
        window.parent.postMessage({ type: 'actv-station-selected', selectionType, stop: selectedStop }, window.location.origin);
        return;
    }
    window.location.href = '/route-finder';
}

function readStoredArray(key) {
    try {
        const value = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(value) ? value.filter(Boolean) : [];
    } catch (error) {
        return [];
    }
}

function cancelSelection() {
    if (window.parent !== window) {
        window.parent.postMessage({ type: 'actv-station-picker-cancelled' }, window.location.origin);
        return;
    }
    window.location.href = '/route-finder';
}

function normalizeStopSearch(value) {
    return String(value || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/[’'`.-]/g, ' ').replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/).filter(Boolean)
        .map(token => ({ santa: 's', san: 's' }[token] || token));
}

function stopSearchScore(name, query) {
    const queryTokens = normalizeStopSearch(query);
    const nameTokens = normalizeStopSearch(name);
    if (!queryTokens.length) return 0;
    let score = 0;
    for (const queryToken of queryTokens) {
        let best = Infinity;
        nameTokens.forEach(nameToken => {
            if (nameToken === queryToken) best = 0;
            else if (nameToken.startsWith(queryToken) || queryToken.startsWith(nameToken)) best = Math.min(best, 1);
            else if (queryToken.length >= 4 && nameToken.length >= 4) {
                const distance = levenshteinDistance(queryToken, nameToken);
                if (distance <= Math.max(1, Math.floor(queryToken.length / 4))) best = Math.min(best, 2 + distance);
            }
        });
        if (best === Infinity) return Infinity;
        score += best;
    }
    const normalizedQuery = normalizeStopSearch(query).join(' ');
    const normalizedName = normalizeStopSearch(name).join(' ');
    if (normalizedName === normalizedQuery) score -= 3;
    else if (normalizedName.includes(normalizedQuery)) score -= 1;
    return score;
}

function levenshteinDistance(a, b) {
    const row = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
        let previous = row[0];
        row[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const current = row[j];
            row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
            previous = current;
        }
    }
    return row[b.length];
}

/**
 * Logica di Ricerca
 */

/** Filtra le fermate e cerca indirizzi in base all'input utente */
function filterStops() {
    const query = document.getElementById('search-input').value.toLowerCase().trim();

    const favoritesSection = document.getElementById('favorites-section');
    const recentSection = document.getElementById('recent-section');
    const allStopsSection = document.getElementById('all-stops-section');

    const zone = document.getElementById('stop-zone').value;
    if (zone || nearby) {
        clearTimeout(debounceTimer);
        addressAbortController?.abort();
        favoritesSection.style.display = recentSection.style.display = 'none';
        allStopsSection.style.display = 'block';
        let stops = query ? computeLocalResults(query).filteredLocalStops : allStops;
        if (zone) stops = stops.filter(stop => zoneOf(stop) === zone);
        if (nearby) {
            stops = stops.filter(s => Number(s.lat) && Number(s.lng)).map(s => ({
                ...s, meters: Math.round(111195 * Math.hypot(s.lat - nearby.latitude,
                    (s.lng - nearby.longitude) * Math.cos(nearby.latitude * Math.PI / 180)))
            })).sort((a,b) => a.meters - b.meters);
        }
        renderAllResults(stops);
        return;
    }
    if (query.length === 0) {
        renderFavorites();
        renderRecent();
        if (allStopsSection) allStopsSection.style.display = allStops.length ? 'block' : 'none';
        renderAllResults(allStops);
        return;
    }

    if (favoritesSection) favoritesSection.style.display = 'none';
    if (recentSection) recentSection.style.display = 'none';
    if (allStopsSection) allStopsSection.style.display = 'block';

    const { filteredLocalStops, suggestions } = computeLocalResults(query);

    // Rendering immediato (gli indirizzi arrivano in modo asincrono)
    renderAllResults(filteredLocalStops, addressResults, suggestions);

    // 3. Ricerca indirizzi via proxy interno (debounce + abort delle
    // richieste obsolete + cache di sessione)
    if (!browsingStops && query.length > 2) {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => fetchAddresses(query), 400);
    } else {
        addressResults = [];
        renderAllResults(filteredLocalStops, [], suggestions);
    }
}

/** Calcola le fermate filtrate e i suggerimenti da preferiti/recenti */
function computeLocalResults(query) {
    const filteredLocalStops = allStops
        .map(stop => ({ stop, score: stopSearchScore(stop.name, query) }))
        .filter(item => item.score !== Infinity)
        .sort((a, b) => a.score - b.score)
        .map(item => item.stop);

    const favorites = readStoredArray('favorite_stops').filter(s => s?.name && (!browsingStops || s.type !== 'address'));
    const recent = readStoredArray('recent_stops');

    const combined = [...favorites, ...recent].filter(s => !browsingStops || s?.type !== 'address');
    const seenKeys = new Set();
    const suggestions = combined.filter(item => {
        if (!item || stopSearchScore(item.name, query) === Infinity) return false;
        const key = item.type === 'address' ? item.name : item.id;
        if (seenKeys.has(key)) return false;
        seenKeys.add(key);
        return true;
    });

    return { filteredLocalStops, suggestions };
}

/** Ri-renderizza i risultati con la query corrente (senza ripartire la debounce) */
function rerenderWithCurrentQuery() {
    const input = document.getElementById('search-input');
    const query = input ? input.value.toLowerCase().trim() : '';
    if (!query || nearby || document.getElementById('stop-zone').value) return;
    const { filteredLocalStops, suggestions } = computeLocalResults(query);
    renderAllResults(filteredLocalStops, addressResults, suggestions);
}

/** Cerca indirizzi tramite il proxy /api/geocode (Nominatim server-side) */
async function fetchAddresses(query) {
    const q = String(query || '').trim();
    if (q.length < 3) {
        addressResults = [];
        return;
    }

    const cacheKey = q.toLowerCase();
    if (geocodeCache.has(cacheKey)) {
        addressResults = geocodeCache.get(cacheKey);
        rerenderWithCurrentQuery();
        return;
    }

    if (addressAbortController) addressAbortController.abort();
    const controller = new AbortController();
    addressAbortController = controller;

    try {
        const response = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`, {
            cache: 'no-store',
            signal: controller.signal
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        const list = Array.isArray(data) ? data : [];

        // Se l'utente ha continuato a scrivere, scarta il risultato stale:
        // la debounce piu' recente farza la sua richiesta.
        const currentQuery = document.getElementById('search-input')?.value?.trim().toLowerCase();
        if (currentQuery !== cacheKey) return;

        addressResults = list
            .filter(item => item && Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lon)))
            .map(item => ({
                type: 'address',
                id: item.id || `addr_${item.place_id || Math.random()}`,
                name: item.parsedName || item.name,
                parsedName: item.parsedName || item.name,
                fullName: item.fullName || item.display_name || item.name,
                locality: item.locality || null,
                lat: Number(item.lat),
                lng: Number(item.lon ?? item.lng),
                ids: []
            }));

        geocodeCache.set(cacheKey, addressResults);
        rerenderWithCurrentQuery();
    } catch (e) {
        if (e?.name === 'AbortError') return;
        console.error('Ricerca indirizzi fallita:', e);
    }
}

/** Visualizza tutti i risultati raggruppati per categoria */
function renderAllResults(stops, addresses = [], suggestions = []) {
    const listEl = document.getElementById('all-stops-list');
    if (!listEl) return;

    let html = '';

    if (suggestions.length > 0) {
        html += `<div class="subsection-title">${actvT('js.sel.histFav','CRONOLOGIA E PREFERITI')}</div>`;
        html += suggestions.map(item => createStopCardHTML(item, false)).join('');
    }

    if (addresses.length > 0) {
        html += '<div class="subsection-title">INDIRIZZI</div>';
        html += addresses.map(addr => createStopCardHTML(addr, false)).join('');
    }

    if (stops.length > 0) {
        if (suggestions.length || addresses.length) html += `<div class="subsection-title">${actvT('js.sel.stops','FERMATE')}</div>`;
        const visibleStops = stops.slice(0, 50);
        html += visibleStops.map(stop => createStopCardHTML(stop, false)).join('');
    }

    if (stops.length === 0 && addresses.length === 0 && suggestions.length === 0) {
        html = `<div class="no-results">${actvT('js.sel.noRes','Nessun risultato trovato')}</div>`;
    }

    listEl.innerHTML = html;
    if (stops.length > 50) {
        let count = 50;
        const more = document.createElement('button');
        more.className = 'btn-secondary';
        more.textContent = actvT('flow.more','Mostra altre fermate');
        more.onclick = () => {
            more.insertAdjacentHTML('beforebegin', stops.slice(count,count+50).map(s => createStopCardHTML(s,false)).join(''));
            count += 50;
            if (count >= stops.length) more.remove();
        };
        listEl.append(more);
    }
}

// Inizializzazione
window.addEventListener('DOMContentLoaded', () => {
    if (browsingStops && urlParams.has('q')) document.getElementById('search-input').value = urlParams.get('q');
    loadStops();
});

// Export per Jest
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { addToRecent, createStopCardHTML, renderAllResults };
}
