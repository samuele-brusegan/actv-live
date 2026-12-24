/**
 * Logica per la ricerca dei percorsi.
 * Gestisce i selettori di data/ora personalizzati e lo stato della ricerca.
 */

// Stato globale della ricerca
const searchState = {
    origin: null,
    destination: null,
    selectedDate: new Date(),
    selectedHour: new Date().getHours(),
    selectedMinute: Math.floor(new Date().getMinutes() / 5) * 5,
    optimize: 'time', // 'time' | 'transfers' | 'walking'
    returnTrip: false,
    returnHour: (new Date().getHours() + 1) % 24,
    returnMinute: Math.floor(new Date().getMinutes() / 5) * 5
};

// Quale orario sta modificando il time-picker: 'departure' | 'return'
let timeModalTarget = 'departure';

/**
 * Gestione Modali (Data e Ora)
 */

let originalDate;
let originalTime;

function openDateModal() {
    originalDate = new Date(searchState.selectedDate);
    document.getElementById('date-modal').style.display = 'flex';
    renderCalendar();
}

function closeDateModal() {
    if (originalDate) searchState.selectedDate = originalDate;
    originalDate = null;
    document.getElementById('date-modal').style.display = 'none';
}

function confirmDate() {
    originalDate = null;
    updateDisplayDateTime();
    closeDateModal();
}

function openTimeModal(target = 'departure') {
    timeModalTarget = target;
    const { selectedHour, selectedMinute, returnHour, returnMinute } = searchState;
    originalTime = { selectedHour, selectedMinute, returnHour, returnMinute };
    document.getElementById('time-modal').style.display = 'flex';
    renderTimePicker();
}

function closeTimeModal() {
    if (originalTime) Object.assign(searchState, originalTime);
    originalTime = null;
    document.getElementById('time-modal').style.display = 'none';
}

function confirmTime() {
    originalTime = null;
    // Salva il valore attualmente centrato nelle ruote (utile se l'utente
    // conferma prima che lo scroll si sia stabilizzato)
    commitWheelValue(document.getElementById('hour-wheel'));
    commitWheelValue(document.getElementById('minute-wheel'));
    updateDisplayDateTime();
    closeTimeModal();
}

function updateDisplayDateTime() {
    const h = searchState.selectedHour.toString().padStart(2, '0');
    const m = searchState.selectedMinute.toString().padStart(2, '0');

    const dateEl = document.getElementById('display-date');
    const timeEl = document.getElementById('display-time');

    if (dateEl) dateEl.textContent = searchState.selectedDate.toLocaleDateString('it-IT');
    if (timeEl) timeEl.textContent = `${h}:${m}`;

    const returnEl = document.getElementById('display-return-time');
    if (returnEl) {
        const rh = searchState.returnHour.toString().padStart(2, '0');
        const rm = searchState.returnMinute.toString().padStart(2, '0');
        returnEl.textContent = `${rh}:${rm}`;
    }
}

/**
 * Logica Calendario
 */

function renderCalendar() {
    const grid = document.getElementById('calendar-grid');
    const monthYearLabel = document.getElementById('calendar-month-year');
    if (!grid || !monthYearLabel) return;

    grid.innerHTML = '';

    const year = searchState.selectedDate.getFullYear();
    const month = searchState.selectedDate.getMonth();

    monthYearLabel.textContent = searchState.selectedDate.toLocaleString('it-IT', {
        month: 'long',
        year: 'numeric'
    });

    const firstDay = new Date(year, month, 1).getDay();
    // Correzione per far iniziare la settimana da Lunedì (getDay: 0=Dom, 1=Lun...)
    const startOffset = (firstDay === 0) ? 6 : firstDay - 1;
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    // Slot vuoti iniziali
    for (let i = 0; i < startOffset; i++) {
        grid.appendChild(document.createElement('div'));
    }

    // Giorni del mese
    for (let d = 1; d <= daysInMonth; d++) {
        const dayEl = document.createElement('button');
        dayEl.type = 'button';
        dayEl.className = 'calendar-day';
        dayEl.textContent = d;

        if (d === searchState.selectedDate.getDate()) {
            dayEl.classList.add('selected');
        }

        dayEl.onclick = () => {
            searchState.selectedDate.setDate(d);
            renderCalendar();
        };

        grid.appendChild(dayEl);
    }
}

function changeMonth(delta) {
    const date = searchState.selectedDate;
    const day = date.getDate();
    date.setMonth(date.getMonth() + delta, 1);
    date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()));
    renderCalendar();
}

/**
 * Logica Time Picker
 */

// Altezza di un singolo elemento della ruota (deve combaciare con .time-item in CSS)
const ITEM_HEIGHT = 40;
// La lista viene ripetuta più volte per simulare lo scorrimento "a riporto"
// (es. minuti: ... 50 -> 55 -> 00 -> 05 ...). Si resta sempre nella copia centrale.
const WHEEL_REPEATS = 9;
const WHEEL_MIDDLE = 4; // Math.floor(WHEEL_REPEATS / 2)

/** Restituisce step e chiave di stato per la ruota indicata */
function wheelConfig(wheel) {
    const isHour = wheel.id === 'hour-wheel';
    const step = isHour ? 1 : 5;
    const key = isHour
        ? (timeModalTarget === 'return' ? 'returnHour' : 'selectedHour')
        : (timeModalTarget === 'return' ? 'returnMinute' : 'selectedMinute');
    return { step, key };
}

function renderTimePicker() {
    const hWheel = document.getElementById('hour-wheel');
    const mWheel = document.getElementById('minute-wheel');
    if (!hWheel || !mWheel) return;

    buildWheel(hWheel, 24, 1);   // Ore 00-23
    buildWheel(mWheel, 60, 5);   // Minuti 00-55 (intervalli di 5m)

    scrollToSelectedTime();
}

function buildWheel(wheel, count, step) {
    wheel.innerHTML = '';
    const valuesCount = count / step;
    wheel.dataset.valuesCount = valuesCount;
    wheel.dataset.step = step;

    // Ripetiamo la lista WHEEL_REPEATS volte per ottenere lo scorrimento circolare
    for (let c = 0; c < WHEEL_REPEATS; c++) {
        for (let i = 0; i < valuesCount; i++) {
            const value = i * step;
            const domIndex = c * valuesCount + i;
            const el = document.createElement('div');
            el.className = 'time-item';
            el.dataset.value = value;
            el.textContent = value.toString().padStart(2, '0');
            // Il tap su un valore lo porta al centro (lo scroll aggiorna lo stato)
            el.addEventListener('click', () => {
                wheel.scrollTo({ top: domIndex * ITEM_HEIGHT, behavior: 'smooth' });
            });
            wheel.appendChild(el);
        }
    }
    updateActiveItem(wheel);
}

/** Evidenzia l'elemento attualmente al centro della ruota */
function updateActiveItem(wheel) {
    if (!wheel) return;
    const index = Math.round(wheel.scrollTop / ITEM_HEIGHT);
    wheel.querySelectorAll('.time-item').forEach((el, idx) => {
        el.classList.toggle('active', idx === index);
    });
}

/** Legge il valore centrato nella ruota e lo salva nello stato (con riporto) */
function commitWheelValue(wheel) {
    if (!wheel) return;
    const { step, key } = wheelConfig(wheel);
    const valuesCount = parseInt(wheel.dataset.valuesCount, 10) || 1;
    const domIndex = Math.round(wheel.scrollTop / ITEM_HEIGHT);
    const valueIndex = ((domIndex % valuesCount) + valuesCount) % valuesCount;
    searchState[key] = valueIndex * step;
}

/** Riporta lo scroll nella copia centrale mantenendo il valore (loop infinito). */
function recenterWheel(wheel) {
    if (!wheel) return;
    const valuesCount = parseInt(wheel.dataset.valuesCount, 10) || 1;
    const domIndex = Math.round(wheel.scrollTop / ITEM_HEIGHT);
    const valueIndex = ((domIndex % valuesCount) + valuesCount) % valuesCount;
    const target = (WHEEL_MIDDLE * valuesCount + valueIndex) * ITEM_HEIGHT;
    if (Math.abs(target - wheel.scrollTop) > 1) {
        wheel.scrollTop = target; // reposizionamento istantaneo e invisibile
        updateActiveItem(wheel);
    }
}

function scrollToSelectedTime() {
    const hWheel = document.getElementById('hour-wheel');
    const mWheel = document.getElementById('minute-wheel');

    const hour = timeModalTarget === 'return' ? searchState.returnHour : searchState.selectedHour;
    const minute = timeModalTarget === 'return' ? searchState.returnMinute : searchState.selectedMinute;

    setTimeout(() => {
        if (hWheel) {
            const vc = parseInt(hWheel.dataset.valuesCount, 10) || 24;
            hWheel.scrollTop = (WHEEL_MIDDLE * vc + hour) * ITEM_HEIGHT;
            updateActiveItem(hWheel);
        }
        if (mWheel) {
            const vc = parseInt(mWheel.dataset.valuesCount, 10) || 12;
            mWheel.scrollTop = (WHEEL_MIDDLE * vc + (Math.floor(minute / 5))) * ITEM_HEIGHT;
            updateActiveItem(mWheel);
        }
    }, 50);
}

/**
 * Gesture: Pull-to-dismiss per i modali
 */

function initPullToCancel(modalId, closeFunc) {
    const modal = document.getElementById(modalId);
    if (!modal) return;

    const content = modal.querySelector('.modal-content');
    const handle = modal.querySelector('.modal-handle');
    if (!content || !handle) return;

    let startY = 0;
    let isDragging = false;

    handle.addEventListener('touchstart', (e) => {
        startY = e.touches[0].clientY;
        isDragging = true;
        content.style.transition = 'none';
    }, { passive: true });

    window.addEventListener('touchmove', (e) => {
        if (!isDragging) return;
        const diff = e.touches[0].clientY - startY;
        if (diff > 0) {
            content.style.transform = `translateY(${diff}px)`;
        }
    }, { passive: false });

    window.addEventListener('touchend', (e) => {
        if (!isDragging) return;
        isDragging = false;
        const diff = e.changedTouches[0].clientY - startY;

        content.style.transition = 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)';

        if (diff > 120) {
            content.style.transform = 'translateY(100%)';
            setTimeout(() => {
                closeFunc();
                content.style.transform = '';
            }, 300);
        } else {
            content.style.transform = '';
        }
    });
}

/**
 * Azioni Principali
 */

let addressRequest;
function choosePlace(type) {
    const dialog = document.getElementById('address-picker');
    const input = document.getElementById('address-query');
    const results = document.getElementById('address-results');
    const status = document.getElementById('address-status');
    const reset = () => {
        addressRequest?.abort();
        results.replaceChildren();
        status.textContent = '';
    };
    reset();
    document.getElementById('address-title').textContent = type === 'origin'
        ? actvT('js.rf.from', 'Da dove parti?') : actvT('js.rf.to', 'Dove vuoi arrivare?');
    input.value = searchState[type]?.type === 'address' ? searchState[type].name : '';
    input.oninput = reset;
    status.textContent = actvT('js.rf.hint', 'Scrivi una via o un luogo. Bussolà trova le fermate per te.');
    dialog.onclose = reset;
    document.getElementById('pick-stop').onclick = () => {
        dialog.close();
        selectStation(type);
    };
    document.getElementById('address-form').onsubmit = async event => {
        event.preventDefault();
        reset();
        const q = input.value.trim();
        if (q.length < 3) {
            status.textContent = actvT('js.rf.short', 'Scrivi almeno tre caratteri.');
            return;
        }
        addressRequest = new AbortController();
        const { signal } = addressRequest;
        status.textContent = actvT('js.rf.loading', 'Cerco indirizzi…');
        try {
            const response = await fetch('/api/geocode?' + new URLSearchParams({ q }), { signal });
            if (!response.ok) throw new Error('geocode');
            const places = await response.json();
            if (signal.aborted) return;
            for (const place of places) {
                if (!place?.name || place.lat == null || place.lon == null ||
                    !Number.isFinite(+place.lat) || !Number.isFinite(+place.lon)) continue;
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = place.name;
                const detail = document.createElement('small');
                detail.textContent = (place.fullName || '').replace(place.name + ', ', '');
                button.append(detail);
                button.onclick = () => {
                    searchState[type] = { ...place, type: 'address', lat: +place.lat, lng: +place.lon, ids: [] };
                    persistState();
                    updateUI();
                    dialog.close();
                };
                results.append(button);
            }
            status.textContent = results.childElementCount
                ? actvT('js.rf.choose', 'Scegli un risultato')
                : actvT('js.rf.empty', 'Nessun risultato. Prova con via e comune.');
        } catch {
            if (!signal.aborted) status.textContent = actvT('js.rf.error', 'Ricerca non disponibile. Riprova o scegli una fermata.');
        }
    };
    dialog.showModal();
    input.select();
}

function selectStation(type) {
    localStorage.setItem('route_selection_mode', type);
    const panel = document.getElementById('station-picker-panel');
    const frame = document.getElementById('station-picker-frame');
    if (panel && frame) {
        frame.src = `/station-selector?type=${encodeURIComponent(type)}&embedded=1`;
        panel.classList.add('is-open');
        panel.setAttribute('aria-hidden', 'false');
        document.body.classList.add('picker-open');
        return;
    }
    window.location.href = `/station-selector?type=${type}`;
}

function closeStationPicker() {
    const panel = document.getElementById('station-picker-panel');
    const frame = document.getElementById('station-picker-frame');
    if (!panel) return;
    panel.classList.remove('is-open');
    panel.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('picker-open');
    if (frame) frame.src = 'about:blank';
}

function swapStations() {
    const temp = searchState.origin;
    searchState.origin = searchState.destination;
    searchState.destination = temp;

    updateUI();
    persistState();
}

function updateUI() {
    const originLabel = document.getElementById('origin-value');
    const destLabel = document.getElementById('destination-value');

    if (originLabel) originLabel.textContent = searchState.origin?.name || actvT('routeFinder.selectDeparture','Seleziona partenza');
    if (destLabel) destLabel.textContent = searchState.destination?.name || actvT('routeFinder.selectDestination','Seleziona destinazione');
}

function updateOptimizeUI() {
    document.querySelectorAll('.optimize-pill').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.value === searchState.optimize);
        btn.setAttribute('aria-pressed', String(btn.dataset.value === searchState.optimize));
    });
}

function returnTimeString() {
    return `${searchState.returnHour.toString().padStart(2, '0')}:${searchState.returnMinute.toString().padStart(2, '0')}`;
}

function persistState() {
    if (searchState.origin) localStorage.setItem('route_origin', JSON.stringify(searchState.origin));
    else localStorage.removeItem('route_origin');

    if (searchState.destination) localStorage.setItem('route_destination', JSON.stringify(searchState.destination));
    else localStorage.removeItem('route_destination');

    localStorage.setItem('route_optimize', searchState.optimize);
    localStorage.setItem('route_return_trip', searchState.returnTrip ? '1' : '0');
    localStorage.setItem('route_return_time', returnTimeString());
}

/** Avvia la ricerca percorsi */
function leaveNow() {
    const now = new Date();
    searchState.selectedDate = now;
    searchState.selectedHour = now.getHours();
    searchState.selectedMinute = now.getMinutes();
    updateDisplayDateTime();
}

function searchRoutes() {
    if (!searchState.origin || !searchState.destination) {
        choosePlace(searchState.origin ? 'destination' : 'origin');
        return;
    }
    if (searchState.origin.id != null && String(searchState.origin.id) === String(searchState.destination.id)) {
        const message = actvT('js.rf.same', 'Scegli una destinazione diversa dalla partenza.');
        if (window.actvAlert) actvAlert(message);
        else alert(message);
        return;
    }

    const date = searchState.selectedDate;
    const dateStr = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map(n => String(n).padStart(2, '0')).join('-');
    const timeStr = `${searchState.selectedHour.toString().padStart(2, '0')}:${searchState.selectedMinute.toString().padStart(2, '0')}`;

    localStorage.setItem('route_departure_date', dateStr);
    localStorage.setItem('route_departure_time', timeStr);
    localStorage.setItem('route_optimize', searchState.optimize);
    localStorage.setItem('route_return_trip', searchState.returnTrip ? '1' : '0');
    localStorage.setItem('route_return_time', returnTimeString());
    localStorage.setItem('route_last_used_at', new Date().toISOString());

    window.location.href = '/route-results';
}

function toggleReturn() {
    const toggle = document.getElementById('return-toggle');
    searchState.returnTrip = toggle ? toggle.checked : false;

    const section = document.getElementById('return-section');
    if (section) section.style.display = searchState.returnTrip ? 'block' : 'none';

    persistState();
}

/* ====================  Tragitti preferiti  ==================== */

function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Carica un tragitto preferito e avvia la ricerca. */
function loadFavoriteRoute(r) {
    searchState.origin = r.origin;
    searchState.destination = r.destination;
    persistState();
    updateUI();
    searchRoutes();
}

/** Attiva/disattiva le notifiche (incl. "bus passato") per l'origine del tragitto. */
async function toggleRouteNotify(r, btn) {
    if (typeof addMonitoredStop === 'undefined' || !r.origin || !r.origin.id) return;

    if (typeof isStopMonitored !== 'undefined' && isStopMonitored(r.origin.id)) {
        removeMonitoredStop(r.origin.id);
        renderFavoriteRoutes();
        return;
    }

    if (!await enableNotifications()) return;
    addMonitoredStop(r.origin.id, r.origin.name, r.origin.service);
    renderFavoriteRoutes();
}

function renderFavoriteRoutes() {
    if (typeof getFavoriteRoutes === 'undefined') return;
    const section = document.getElementById('favorite-routes-section');
    const list = document.getElementById('favorite-routes-list');
    if (!section || !list) return;

    const routes = getFavoriteRoutes();
    if (!routes.length) {
        section.style.display = 'none';
        list.innerHTML = '';
        return;
    }
    section.style.display = 'block';
    list.innerHTML = '';

    routes.forEach(r => {
        const monitored = (typeof isStopMonitored !== 'undefined') && r.origin && isStopMonitored(r.origin.id);
        const lineBadge = r.line ? `<span class="fav-route-line">${escapeHtml(r.line.split('_')[0])}</span>` : '';

        const row = document.createElement('div');
        row.className = 'favorite-route-row';
        row.innerHTML = `
            <button class="fav-route-main" type="button">
                ${lineBadge}
                <span class="fav-route-text">${escapeHtml(r.origin && r.origin.name)} \u2192 ${escapeHtml(r.destination && r.destination.name)}</span>
            </button>
            <button aria-pressed="${monitored}" class="fav-route-bell ${monitored ? 'active' : ''}" type="button" title="${actvT('js.rf.notify','Avvisami quando passa il bus')}">\u{1F514}</button>
            <button class="fav-route-del" type="button" title="${actvT('js.rf.remove','Rimuovi tragitto')}">\u00D7</button>
        `;
        row.querySelector('.fav-route-main').addEventListener('click', () => loadFavoriteRoute(r));
        row.querySelector('.fav-route-bell').hidden = !/^\d+(-\d+)*$/.test(r.origin?.id);
        row.querySelector('.fav-route-bell').addEventListener('click', (e) => { e.stopPropagation(); toggleRouteNotify(r, e.currentTarget); });
        row.querySelector('.fav-route-del').addEventListener('click', (e) => {
            e.stopPropagation();
            if (typeof removeFavoriteRoute !== 'undefined') removeFavoriteRoute(r.key);
            renderFavoriteRoutes();
        });
        list.appendChild(row);
    });
}

// Inizializzazione al caricamento
window.addEventListener('DOMContentLoaded', () => {
    window.addEventListener('message', (event) => {
        if (event.origin !== window.location.origin) return;
        if (event.data?.type === 'actv-station-picker-cancelled') {
            closeStationPicker();
            return;
        }
        if (event.data?.type !== 'actv-station-selected') return;
        const selected = event.data.stop;
        if (!selected) return;
        if (event.data.selectionType === 'destination') searchState.destination = selected;
        else searchState.origin = selected;
        updateUI();
        persistState();
        closeStationPicker();
    });
    // Carica dati salvati
    const savedOrigin = localStorage.getItem('route_origin');
    const savedDest = localStorage.getItem('route_destination');
    const savedOptimize = localStorage.getItem('route_optimize');

    if (savedOrigin) searchState.origin = JSON.parse(savedOrigin);
    if (savedDest) searchState.destination = JSON.parse(savedDest);
    if (savedOptimize && ['time', 'transfers', 'walking'].includes(savedOptimize)) {
        searchState.optimize = savedOptimize;
    }

    // Ripristina stato "ritorno"
    if (localStorage.getItem('route_return_trip') === '1') {
        searchState.returnTrip = true;
    }
    const savedReturnTime = localStorage.getItem('route_return_time');
    if (savedReturnTime && /^\d{2}:\d{2}$/.test(savedReturnTime)) {
        const [rh, rm] = savedReturnTime.split(':').map(Number);
        searchState.returnHour = rh;
        searchState.returnMinute = rm;
    }

    updateUI();
    updateDisplayDateTime();
    updateOptimizeUI();
    const options = document.querySelector('.journey-options');
    if (options) options.open = searchState.returnTrip || searchState.optimize !== 'time';
    renderFavoriteRoutes();

    // Sincronizza UI del toggle ritorno
    const returnToggle = document.getElementById('return-toggle');
    if (returnToggle) returnToggle.checked = searchState.returnTrip;
    const returnSection = document.getElementById('return-section');
    if (returnSection) returnSection.style.display = searchState.returnTrip ? 'block' : 'none';

    // Optimization pills
    document.querySelectorAll('.optimize-pill').forEach(btn => {
        btn.addEventListener('click', () => {
            searchState.optimize = btn.dataset.value;
            updateOptimizeUI();
            persistState();
        });
    });

    initPullToCancel('date-modal', closeDateModal);
    initPullToCancel('time-modal', closeTimeModal);

    // Selezione dell'orario tramite scroll della ruota (aggiorna lo stato
    // quando lo scroll si stabilizza, evidenziando l'elemento al centro)
    ['hour-wheel', 'minute-wheel'].forEach(id => {
        const wheel = document.getElementById(id);
        if (!wheel) return;
        let settleTimer = null;
        wheel.addEventListener('scroll', () => {
            updateActiveItem(wheel);
            clearTimeout(settleTimer);
            settleTimer = setTimeout(() => {
                if (!originalTime) return;
                commitWheelValue(wheel);
                recenterWheel(wheel);
            }, 120);
        });
        // Su desktop un singolo scatto della rotellina copre più elementi:
        // lo normalizziamo a un solo elemento per scatto.
        wheel.addEventListener('wheel', (e) => {
            e.preventDefault();
            const dir = e.deltaY > 0 ? 1 : -1;
            const maxIndex = wheel.children.length - 1;
            const currentIndex = Math.round(wheel.scrollTop / ITEM_HEIGHT);
            const targetIndex = Math.min(Math.max(currentIndex + dir, 0), maxIndex);
            wheel.scrollTo({ top: targetIndex * ITEM_HEIGHT, behavior: 'smooth' });
        }, { passive: false });
    });
});

// Export per Jest
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { searchState, swapStations, updateDisplayDateTime, searchRoutes, updateOptimizeUI, toggleReturn };
}
