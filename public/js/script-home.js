/** Shared stop catalog for the home search, favourites and nearby map. */
function homeStoredStops(key) {
    try {
        const items = JSON.parse(localStorage.getItem(key));
        return Array.isArray(items) ? items.filter(s => s?.name && s.type !== 'address') : [];
    } catch { return []; }
}

function homeEscape(value) {
    return String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function homeStopRow(stop, favorite = false) {
    const ids = stop.ids?.length ? stop.ids : [stop.id];
    const url = typeof actvStopUrl === 'function' ? actvStopUrl(stop.name) :
        '/aut/stops/stop?id=' + encodeURIComponent(ids.join('-')) + '&name=' + encodeURIComponent(stop.name);
    const water = stop.service === 'navigation';
    const icon = water
        ? '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12V6h14v6M9 6V3h6v3M2 14l10-4 10 4-3 5M2 14l3 5M2 21q2-2 5 0t5 0 5 0"/></svg>'
        : '<span class="transit-bus" aria-hidden="true"></span>';
    const lines = Array.isArray(stop.lines) ? stop.lines.map(l => l.alias || l) : [];
    const detail = lines.length ? lines.slice(0,4).join(' · ') + (lines.length > 4 ? ' +' + (lines.length-4) : '') : ids.join(' · ');
    const distance = stop.distance == null ? '' : stop.distance < 1 ? Math.round(stop.distance*1000) + ' m' : stop.distance.toFixed(1) + ' km';
    const kind = water ? actvT('alerts.water','Vaporetto') : 'Bus';
    return '<a class="stop-card home-stop" href="' + url + '">' +
        '<span class="stop-symbol' + (water ? ' water' : '') + '">' + icon + '</span>' +
        '<span class="home-stop-copy"><strong>' + homeEscape(stop.name) + '</strong><small>' +
        (favorite ? '<span class="visually-hidden">' + actvT('home.preferred','★ Preferita') + '</span>' : '') +
        (!water && lines.length ? '<span class="visually-hidden">Bus </span>' + stopLineTags(stop,4)
            : kind + ' · ' + homeEscape(detail)) + '</small></span>' +
        '<span class="home-distance">' + distance + '</span><span class="home-arrow" aria-hidden="true">›</span></a>';
}

function createFavoriteCardHTML(stop) { return homeStopRow(stop,true); }

function renderFavorites(stations = []) {
    const favorites = homeStoredStops('favorite_stops');
    document.getElementById('favorites-section').hidden = !favorites.length;
    const catalog = new Map(stations.map(s => [s.name,s]));
    document.getElementById('favorites-list').innerHTML = favorites.map(s => createFavoriteCardHTML(catalog.get(s.name) || s)).join('');
}

function homeSearchKey(value) {
    return value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
        .replace(/\bp\.le\b/g,'piazzale').replace(/\bf\.te\b/g,'fondamente')
        .replace(/["'.’]/g,'').trim().replace(/\s+/g,' ');
}

function homeSearch(stations, input) {
    const query = homeSearchKey(input);
    if (!query) return [];
    const terms = query.split(' ');
    return stations.filter(s => s.ids.includes(query) || terms.every(term => s.search.includes(term)))
        .sort((a,b) => Number(b.ids.includes(query))-Number(a.ids.includes(query)) ||
            Number(b.search.startsWith(query))-Number(a.search.startsWith(query)) || a.name.localeCompare(b.name,'it'));
}

function setupHomeSearch(catalog) {
    const input = document.getElementById('home-query');
    const results = document.getElementById('home-results');
    const matches = document.getElementById('home-matches');
    const dashboard = document.getElementById('home-dashboard');
    const more = document.getElementById('all-results');
    input.oninput = async () => {
        const query = input.value.trim();
        results.hidden = !query;
        dashboard.hidden = !!query;
        if (!query) return;
        more.href = '/stopList?q=' + encodeURIComponent(query);
        const stations = await catalog;
        if (input.value.trim() !== query) return;
        const found = homeSearch(stations,query);
        results.querySelector('h2').textContent = actvT(!stations.length ? 'home.noStops' : found.length ? 'home.results' : 'home.noMatches');
        matches.innerHTML = found.slice(0,8).map(s => homeStopRow(s)).join('');
    };
    document.getElementById('home-clear').onclick = () => { input.value = ''; input.oninput(); input.focus(); };
    input.form.onsubmit = event => {
        if (input.value.trim() && matches.firstElementChild) {
            event.preventDefault();
            matches.firstElementChild.click();
        }
    };
}

async function initHomeMap() {
    const catalog = fetchAllStations();
    setupHomeSearch(catalog);
    renderFavorites();
    const toggle = document.getElementById('home-map-toggle');
    toggle.disabled = true;
    const panel = document.getElementById('map-container');
    const status = document.getElementById('status');
    const list = document.getElementById('nearby-list');
    const stations = await catalog;
    renderFavorites(stations);
    window.addEventListener('pageshow',() => renderFavorites(stations));
    if (!stations.length) {
        status.textContent = actvT('home.noStops');
        toggle.hidden = true;
        return;
    }
    let map, position, nearby = [];
    function center() {
        if (!map || !position) return;
        const bounds = L.latLngBounds([position]);
        nearby.forEach(s => {
            bounds.extend([s.lat,s.lng]);
            s.marker.setStyle({color:'#00754a',fillOpacity:1,radius:7}).setPopupContent(createPopupContent(s,true));
        });
        L.circleMarker(position,{radius:8,color:'white',fillColor:'#1161cb',fillOpacity:1})
            .bindPopup(actvT('js.home.myPos')).addTo(map);
        map.fitBounds(bounds,{padding:[35,35],maxZoom:17});
    }
    toggle.disabled = false;
    toggle.hidden = typeof L === 'undefined';
    toggle.onclick = () => {
        panel.hidden = !panel.hidden;
        toggle.setAttribute('aria-expanded',String(!panel.hidden));
        toggle.querySelector('span').textContent = actvT(panel.hidden ? 'home.map' : 'home.closeMap');
        if (panel.hidden) return;
        if (map) return map.invalidateSize();
        map = L.map('map',{fullscreenControl:{pseudoFullscreen:true}}).setView([45.4384,12.3359],12);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{
            attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 19
        }).addTo(map);
        stations.forEach(s => {
            s.marker = L.circleMarker([s.lat,s.lng],{color:'#0078A8',fillOpacity:.45,radius:3,weight:1})
                .bindPopup(createPopupContent(s)).addTo(map);
        });
        map.on('zoomend',() => stations.forEach(s => s.marker.setRadius(radiusForZoom(map.getZoom()) + (nearby.includes(s) ? 2 : 0))));
        center();
    };
    function unavailable() {
        const recent = homeStoredStops('recent_stops').slice(0,3);
        const hubs = ['P.le Roma "F"','MESTRE CENTRO B2','Rialto "A"'].map(name => stations.find(s => s.name === name)).filter(Boolean);
        const rows = recent.length ? recent.map(s => stations.find(item => item.name === s.name) || s) : hubs;
        document.querySelector('#nearby-section h2').textContent = actvT(recent.length ? 'home.recent' : 'home.hubs');
        status.textContent = actvT('home.noGps');
        list.innerHTML = rows.map(s => homeStopRow(s)).join('');
    }
    if (!navigator.geolocation) return unavailable();
    navigator.geolocation.getCurrentPosition(({coords}) => {
        position = [coords.latitude,coords.longitude];
        stations.forEach(s => { s.distance = calculateDistance(...position,s.lat,s.lng); });
        nearby = [...stations].sort((a,b) => a.distance-b.distance).slice(0,3);
        status.hidden = true;
        list.innerHTML = nearby.map(s => homeStopRow(s)).join('');
        center();
    },unavailable,{timeout:8000,maximumAge:60000});
}

// Stessa anagrafica GTFS della ricerca, comprese le fermate di navigazione.
async function fetchAllStations() {
    try {
        const response = await fetch('/api/stops?lines=1');
        if (!response.ok) return [];
        const data = await response.json();
        // Unisci le fermate con lo stesso nome (es. le due direzioni di
        // "Zelarino Chiesa"): una sola voce con tutti gli id concatenati.
        const byName = new Map();
        (data || []).forEach(s => {
            const name = String(s.stop_name || '').replace(/\[\d+\]/g, '').trim();
            const key = name.toLocaleLowerCase('it-IT').replace(/\s+/g, ' ');
            const lat = Number(s.stop_lat), lng = Number(s.stop_lon);
            if (!name || !lat || !lng || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
            const ids = String(s.data_url || s.stop_id || '').split('-web-aut')[0].split('-').filter(Boolean);
            const existing = byName.get(key);
            if (existing) {
                Object.assign(existing.lineTags,s.lineTags);
                (s.lines || []).forEach(line => existing.lines.add(line));
                ids.forEach(id => { if (!existing.ids.includes(id)) existing.ids.push(id); });
            } else {
                byName.set(key, { name, ids, lat, lng, service:s.service, lineTags:{...s.lineTags}, lines:new Set(s.lines || []) });
            }
        });
        return Array.from(byName.values()).map(s => ({
            id: s.ids.join('-') + '-web-aut',
            ids: s.ids,
            name: s.name, service:s.service, lineTags:s.lineTags, lines:[...s.lines], search:homeSearchKey(s.name),
            lat: s.lat,
            lng: s.lng
        }));
    } catch (e) {
        return [];
    }
}

function createPopupContent(station, includeDist = false) {
    const cleanId = station.id.split('-web-aut')[0];
    return `
        <b>Stazione:</b> ${homeEscape(station.name)}<br>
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
        localStorage.setItem('route_departure_date', [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-'));
        localStorage.setItem('route_departure_time', now.toTimeString().slice(0, 5));
    }, { once: true });
    section.classList.add('is-visible');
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
window.addEventListener('DOMContentLoaded', () => {
    renderJourneyResume();

    showHomeTutorialIfFirstRun();
    initHomeMap();
    checkImportantNotices();
});

// Export per Jest
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { homeSearch, homeSearchKey, calculateDistance, createFavoriteCardHTML, createPopupContent, radiusForZoom };
}
