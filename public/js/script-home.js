/**
 * Logica principale della Home Page.
 * Gestisce i preferiti, la mappa delle fermate vicine e gli avvisi di servizio.
 */

/**
 * Gestione UI Preferiti
 */

function renderFavorites() {
    const favorites = JSON.parse(localStorage.getItem('favorite_stops') || '[]');
    const section = document.getElementById('favorites-section');
    const list = document.getElementById('favorites-list');
    const hr = document.getElementById('hr_favorites');

    if (!section || !list) return;

    if (favorites.length === 0) {
        section.style.display = 'none';
        if (hr) hr.style.display = 'none';
        return;
    }

    section.style.display = 'block';
    if (hr) hr.style.display = 'block';

    list.innerHTML = favorites.map(stop => createFavoriteCardHTML(stop)).join('');
}

function createFavoriteCardHTML(stop) {
    const ids = stop.ids || [stop.id];
    const encodedName = encodeURIComponent(stop.name);
    const idBadges = ids.map(id =>
        `<div class="id-badge-small">${id}</div>`
    ).join('');

    return `
        <a href="${typeof actvStopUrl === 'function' ? actvStopUrl(stop.name) : `/aut/stops/stop?id=${ids.join('-')}&name=${encodedName}`}" class="stop-card">
            <div class="d-flex align-items-center w-100">
                <div class="id-badges-container">
                    ${idBadges}
                </div>
                <div class="stop-info ms-3">
                    <span class="stop-name d-block">${stop.name}</span>
                    <span class="stop-desc">★ Preferita</span>
                </div>
            </div>
            <div class="chevron">›</div>
        </a>
    `;
}

/**
 * Gestione Mappa e Geolocalizzazione
 */

async function initHomeMap() {
    renderFavorites();

    const map = L.map('map', {
        attributionControl: true,
        fullscreenControl: { pseudoFullscreen: true }
    }).setView([45.4384, 12.3359], 12);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);

    const stations = await fetchAllStations();
    let userMarker = null;

    // Stili icone mappa
    const stopStyle = { color: '#0078A8', fillColor: '#0078A8', fillOpacity: 0.3, radius: 3, weight: 1 };
    const nearStopStyle = { color: '#E60000', fillColor: '#E60000', fillOpacity: 0.7, radius: 4, weight: 1 };

    // Disegna tutte le stazioni
    stations.forEach(s => {
        s.marker = L.circleMarker([s.lat, s.lng], stopStyle)
            .bindPopup(createPopupContent(s))
            .addTo(map);
    });

    // Adatta il raggio dei pallini al livello di zoom (più grandi in zoom-in)
    const updateMarkerRadii = () => {
        const r = radiusForZoom(map.getZoom());
        stations.forEach(s => {
            if (s.marker) s.marker.setRadius((s.marker._isNear ? 1 : 0) + r);
        });
    };
    map.on('zoomend', updateMarkerRadii);
    updateMarkerRadii();

    // Localizzazione utente
    map.locate({ setView: true, maxZoom: 15 });

    map.on('locationfound', (e) => {
        if (userMarker) map.removeLayer(userMarker);

        userMarker = L.circleMarker(e.latlng, {
            color: '#009E61', fillColor: '#009E61', fillOpacity: 0.9, radius: 8
        }).addTo(map).bindPopup(actvT('js.home.myPos','La tua posizione')).openPopup();

        // Trova le 3 più vicine
        const near = stations.map(s => ({
            ...s,
            distance: calculateDistance(e.latlng.lat, e.latlng.lng, s.lat, s.lng)
        })).sort((a, b) => a.distance - b.distance).slice(0, 3);

        updateNearbyUI(near, map, e.latlng);

        // Evidenzia sulla mappa
        near.forEach(s => {
            s.marker._isNear = true;
            s.marker.setStyle(nearStopStyle).setPopupContent(createPopupContent(s, true));
        });
        updateMarkerRadii();

        // Mostra banner successo temporaneo
        showStatusBanner(actvT('js.home.posFound','Posizione trovata. Ecco le stazioni più vicine.'));
    });

    map.on('locationerror', (e) => console.warn(actvT('js.home.geoErr','Errore localizzazione:'), e.message));
}

/** Carica l'elenco fermate dal backend ACTV */
async function fetchAllStations() {
    try {
        const response = await fetch('https://oraritemporeale.actv.it/aut/backend/page/stops');
        if (!response.ok) return [];
        const data = await response.json();
        // Unisci le fermate con lo stesso nome (es. le due direzioni di
        // "Zelarino Chiesa"): una sola voce con tutti gli id concatenati.
        const byName = new Map();
        (data || []).forEach(s => {
            const name = String(s.description || '').replace(/\[\d+\]/g, '').trim();
            const key = name.toLocaleLowerCase('it-IT').replace(/\s+/g, ' ');
            const ids = String(s.name || '').split('-web-aut')[0].split('-').filter(Boolean);
            const existing = byName.get(key);
            if (existing) {
                ids.forEach(id => { if (!existing.ids.includes(id)) existing.ids.push(id); });
            } else {
                byName.set(key, { name, ids, lat: s.latitude, lng: s.longitude });
            }
        });
        return Array.from(byName.values()).map(s => ({
            id: s.ids.join('-') + '-web-aut',
            ids: s.ids,
            name: s.name,
            lat: s.lat,
            lng: s.lng
        }));
    } catch (e) {
        return [];
    }
}

/** Aggiorna la lista testuale delle fermate vicine */
function updateNearbyUI(near, map, userPos) {
    const list = document.getElementById('nearby-list');
    const section = document.getElementById('nearby-section');
    const hr = document.getElementById('hr_nearby');

    if (!list || near.length === 0) return;

    section.style.display = 'block';
    if (hr) hr.style.display = 'block';

    list.innerHTML = near.map(stop => {
        const ids = stop.ids || stop.id.split('-web-aut')[0].split('-');
        const idBadges = ids.map(id => `<div class="id-badge-small">${id}</div>`).join('');

        return `
            <a href="${typeof actvStopUrl === 'function' ? actvStopUrl(stop.name) : `/aut/stops/stop?id=${ids.join('-')}&name=${encodeURIComponent(stop.name)}`}" class="stop-card">
                <div class="d-flex align-items-center w-100">
                    <div class="id-badges-container">${idBadges}</div>
                    <div class="stop-info ms-3">
                        <span class="stop-name d-block">${stop.name}</span>
                        <span class="stop-desc">${stop.distance.toFixed(2)} km</span>
                    </div>
                </div>
                <div class="chevron">›</div>
            </a>
        `;
    }).join('');

    // Adatta mappa per mostrare utente e fermate vicine
    const bounds = L.latLngBounds([userPos]);
    near.forEach(s => bounds.extend([s.lat, s.lng]));
    map.fitBounds(bounds, { padding: [40, 40] });
}

function createPopupContent(station, includeDist = false) {
    const cleanId = station.id.split('-web-aut')[0];
    return `
        <b>Stazione:</b> ${station.name}<br>
        ${includeDist ? `Distanza: ${station.distance.toFixed(2)} km<br>` : ''}
        <a href="${typeof actvStopUrl === 'function' ? actvStopUrl(station.name) : `/aut/stops/stop?id=${cleanId}&name=${encodeURIComponent(station.name)}`}">Vedi passaggi</a>
    `;
}

/** Raggio (px) dei pallini fermata in funzione dello zoom della mappa. */
function radiusForZoom(zoom) {
    // Cresce con lo zoom, con limiti min/max sensati
    return Math.max(2, Math.min(12, Math.round(zoom - 9)));
}

function calculateDistance(lat1, lon1, lat2, lon2) {
    const R = 6371; // km
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function showStatusBanner(text) {
    const el = document.getElementById('status');
    if (!el) return;
    el.className = "alert alert-success d-flex align-items-center animate__animated animate__fadeIn m-3";
    el.innerHTML = `<div>${text}</div>`;
    setTimeout(() => el.classList.replace('animate__fadeIn', 'animate__fadeOut'), 3000);
    setTimeout(() => el.style.display = 'none', 3500);
}

/**
 * Gestione Avvisi Importanti
 * Il pallino rosso compare quando il rilevamento sciopero e' attivo:
 * nessuna fermata campionata ha passaggi in tempo reale, oppure una delle
 * fermate riporta la parola "sciopero" nel campo text della sua pagina
 * (in quel caso il testo ACTV viene mostrato nel modale).
 */

const STRIKE_SAMPLE_SIZE = 15;

async function checkImportantNotices() {
    // Fra le 00:00 e le 05:00 il realtime ACTV smette di trasmettere anche
    // in condizioni normali: non e' uno sciopero.
    if (new Date().getHours() < 5) return;

    try {
        const response = await fetch('https://oraritemporeale.actv.it/aut/backend/page/stops', { cache: 'no-cache' });
        if (!response.ok) return;
        const data = await response.json();

        const stops = (Array.isArray(data) ? data : []).map(s => ({
            rawId: String(s.name || ''),
            id: String(s.name || '').replace(/-web-aut$/, ''),
            name: String(s.description || '').replace(/\[\d+\]/g, '').trim()
        })).filter(s => s.rawId && s.id);
        if (!stops.length) return;

        // Campione distribuito sull'elenco, non solo le prime fermate.
        const step = Math.max(1, Math.floor(stops.length / STRIKE_SAMPLE_SIZE));
        const sample = [];
        for (let i = 0; i < stops.length && sample.length < STRIKE_SAMPLE_SIZE; i += step) {
            sample.push(stops[i]);
        }

        const checks = await Promise.all(sample.map(async stop => {
            try {
                const ctrl = new AbortController();
                const timeoutId = setTimeout(() => ctrl.abort(), 3000);
                const [passagesRes, pageRes] = await Promise.all([
                    fetch(`https://oraritemporeale.actv.it/aut/backend/passages/${stop.rawId}`, { cache: 'no-cache', signal: ctrl.signal }),
                    fetch(`https://oraritemporeale.actv.it/aut/backend/page/${stop.rawId}`, { cache: 'no-cache', signal: ctrl.signal })
                ]);
                clearTimeout(timeoutId);
                const passages = passagesRes.ok ? await passagesRes.json() : null;
                const page = pageRes.ok ? await pageRes.json() : null;
                return {
                    stop,
                    hasPassages: Array.isArray(passages) ? passages.length > 0 : null,
                    text: String(page?.text || '')
                };
            } catch (e) { return null; /* errori di rete: fermata ignorata */ }
        }));

        const valid = checks.filter(Boolean);
        // Sciopero dichiarato: una fermata campionata riporta "sciopero" nel
        // campo text della sua pagina.
        const strikeNotice = valid.map(r => r.text).find(t => /sciopero/i.test(t)) || '';
        // Altrimenti sciopero solo se NESSUNA fermata campionata ha passaggi:
        // una fermata irraggiungibile rende il test inconclusivo (come prima).
        const noneHasPassages = valid.length === sample.length && valid.every(r => r.hasPassages === false);
        if (!strikeNotice && !noneHasPassages) return;

        const emptyStops = valid.filter(r => r.hasPassages === false).map(r => r.stop);
        const btn = document.getElementById('important-info-btn');
        if (btn) {
            btn.classList.remove('hidden');
            btn.onclick = () => showStrikeModal(emptyStops, strikeNotice);
        }
    } catch (e) {
        console.error("Errore rilevamento sciopero:", e);
    }
}

function showStrikeModal(stops, noticeText = '') {
    const toast = document.getElementById('important-info-toast');
    if (!toast) return;
    toast.style.display = 'flex';

    const stopLinks = stops.map(s => {
        const label = s.name || `${actvT('js.home.stop','Fermata')} ${s.id}`;
        const href = (typeof actvStopUrl === 'function' && s.name)
            ? actvStopUrl(s.name)
            : `/aut/stops/stop?id=${encodeURIComponent(s.id)}&name=${encodeURIComponent(label)}`;
        return `<a class="strike-stop-link" href="${href}"><span class="strike-stop-name">${label}</span><span class="strike-stop-id">#${s.id}</span></a>`;
    }).join('');

    const noticeBlock = noticeText
        ? `<p class="strike-text strike-notice">${noticeText}</p>`
        : '';
    const listBlock = stops.length
        ? `<p class="strike-subtitle">${actvT('js.home.strikeStops','Fermate senza passaggi rilevati:')}</p><div class="strike-stop-list">${stopLinks}</div>`
        : '';

    toast.innerHTML = `
        <div class="strike-card" role="alertdialog" aria-modal="true" aria-labelledby="strike-title">
            <div class="strike-head">
                <span class="strike-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2.5 19.5h19L12 3Zm0 7v4m0 3.5h.01"/></svg></span>
                <h5 class="strike-title" id="strike-title">${noticeText ? actvT('js.home.strike','Sciopero') : actvT('js.home.strikeMaybe','Possibile sciopero in corso')}</h5>
            </div>
            ${noticeBlock || `<p class="strike-text">${actvT('js.home.strikeText','Il servizio in tempo reale non risponde su {n} fermate controllate:',{n:'<strong>'+stops.length+'</strong>'})}
${actvT('js.home.strikeText2',"è probabile uno sciopero o un'interruzione del servizio. Gli orari previsti potrebbero non essere rispettati.")}</p>`}
            ${listBlock}
            <button class="btn btn-primary strike-ok" onclick="document.getElementById('important-info-toast').style.display='none'">${actvT('js.home.gotIt','Ho capito')}</button>
        </div>
    `;
}

function renderJourneyResume() {
    const section = document.getElementById('journey-resume');
    const label = document.getElementById('journey-resume-title');
    const resume = document.getElementById('resume-journey');
    if (!section || !label || !resume) return;

    let origin = null;
    let destination = null;
    try {
        origin = JSON.parse(localStorage.getItem('route_origin') || 'null');
        destination = JSON.parse(localStorage.getItem('route_destination') || 'null');
    } catch (error) {
        return;
    }
    if (!origin?.name || !destination?.name) return;

    label.textContent = `${origin.name} → ${destination.name}`;
    resume.addEventListener('click', () => {
        const now = new Date();
        now.setMinutes(Math.ceil(now.getMinutes() / 5) * 5, 0, 0);
        localStorage.setItem('route_departure_date', now.toISOString().split('T')[0]);
        localStorage.setItem('route_departure_time', now.toTimeString().slice(0, 5));
    }, { once: true });
    section.classList.add('is-visible');
}

function setupLicenseShortcut() {
    const license = document.getElementById('footer-licence');
    if (!license) return;

    let clicks = 0;
    let resetTimer = null;
    license.addEventListener('click', () => {
        clicks += 1;
        clearTimeout(resetTimer);
        resetTimer = setTimeout(() => { clicks = 0; }, 1500);

        if (clicks === 7) {
            window.location.assign('/route');
        }
    });
}

/** Pannello di benvenuto mostrato solo al primo avvio */
function showHomeTutorialIfFirstRun() {
    const el = document.getElementById('home-tutorial');
    if (!el) return;
    try {
        if (localStorage.getItem('home_tutorial_seen')) return;
        el.style.display = 'block';
    } catch (e) {
        el.style.display = 'block';
    }
}

function dismissHomeTutorial() {
    const el = document.getElementById('home-tutorial');
    if (el) el.style.display = 'none';
    try { localStorage.setItem('home_tutorial_seen', '1'); } catch (e) {}
}

// Inizializzazione Completa
window.onload = () => {
    renderJourneyResume();
    setupLicenseShortcut();
    showHomeTutorialIfFirstRun();
    initHomeMap();
    checkImportantNotices();
};

// Export per Jest
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { calculateDistance, createFavoriteCardHTML, createPopupContent, showStatusBanner, radiusForZoom };
}
