/**
 * Gestione notifiche push per ritardi ACTV.
 * Sincronizza le preferenze con il server e usa il controllo locale
 * se Web Push non è disponibile.
 */

const DELAY_THRESHOLD_KEY = 'notification_delay_threshold';
const NOTIFICATIONS_ENABLED_KEY = 'notifications_enabled';
const MONITORED_STOPS_KEY = 'monitored_stops';
const CHECK_INTERVAL = 60000; // 1 minuto

let checkIntervalId = null;

// Serialise updates so that rapid threshold changes cannot overwrite the latest choice.
let pushQueue = Promise.resolve();
let pushActive = false;
const PUSH_OPT_IN = 'bussola_push_opt_in';

function alertPreferences() {
    const defaults = { arrival: 0, passed: true, lines: '', direction: '', days: [1,2,3,4,5,6,7], from: '00:00', to: '00:00' };
    try { return { ...defaults, ...JSON.parse(localStorage.getItem('alert_preferences')) }; }
    catch { return defaults; }
}

function alertWindowOpen(prefs, date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Rome', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(date);
    const {weekday, hour, minute} = Object.fromEntries(parts.map(p => [p.type, p.value]));
    const time = hour + ':' + minute;
    let day = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].indexOf(weekday) + 1;
    const {from, to} = prefs;
    if (from > to && time < to) day = day === 1 ? 7 : day - 1;
    return prefs.days.includes(day) && (from === to || (from < to ? time >= from && time < to : time >= from || time < to));
}

function matchesAlert(p, prefs, routes) {
    if (Array.isArray(routes)) {
        const line = String(p.line || '').split('_')[0];
        const normalize = value => String(value || '').trim().toLocaleLowerCase('it');
        return !routes.length || routes.some(r => normalize(r.line) === normalize(line) && normalize(r.dest) === normalize(p.destination));
    }
    const lines = prefs.lines.toUpperCase().split(',').map(s => s.trim()).filter(Boolean);
    return (!lines.length || lines.includes(String(p.line || '').split('_')[0].toUpperCase()))
        && String(p.destination || '').toLowerCase().includes(prefs.direction.toLowerCase());
}

function showPushStatus(mode) {
    const labels = {
        active: ['js.push.active', 'Avvisi attivi anche con Bussolà chiusa.'],
        local: ['js.push.local', 'Avvisi disponibili solo con la pagina aperta.'],
        pending: ['js.push.pending', 'Attivazione degli avvisi in corso…'],
        retry: ['js.push.retry', 'Modifiche non sincronizzate. Riproveremo alla riconnessione.']
    };
    const el = document.getElementById('push-status');
    if (!el || (el.closest('.ride-choice') && !currentRideAlert())) return;
    if (document.getElementById('alerts') && !areNotificationsEnabled()) {
        el.textContent = actvT('profile.disabled');
    } else {
        el.textContent = mode ? actvT(...labels[mode]) : '';
    }
}

function currentRideAlert() {
    try {
        const ride = JSON.parse(localStorage.getItem('ride_alert'));
        if (ride?.expires > Date.now() / 1000) return ride;
    } catch { /* discard invalid or expired reminder */ }
    localStorage.removeItem('ride_alert');
    return null;
}

function syncPush() {
    if (!localStorage.getItem(PUSH_OPT_IN)) return pushQueue;
    pushQueue = pushQueue.then(async () => {
        const stops = areNotificationsEnabled() ? getMonitoredStops() : [];
        const ride = currentRideAlert();
        const wantsPush = stops.length > 0 || !!ride;
        if (wantsPush && !pushActive) showPushStatus('pending');
        if (!('PushManager' in window) || !navigator.serviceWorker) {
            if (wantsPush) throw new Error('Unsupported');
            localStorage.removeItem(PUSH_OPT_IN);
            stopDelayMonitoring();
            showPushStatus(null);
            return;
        }
        const registration = await navigator.serviceWorker.getRegistration() || await registerServiceWorker();
        if (!registration?.pushManager) throw new Error('No worker');
        if (!registration.active && registration.installing) await navigator.serviceWorker.ready;
        let sub = await registration.pushManager.getSubscription();
        if (wantsPush) {
            if (window.Notification?.permission !== 'granted') throw new Error('Permission required');
            const response = await fetch('/api/web-push', { cache: 'no-store' });
            if (!response.ok) throw new Error('Unavailable');
            const { key } = await response.json();
            if (!key) throw new Error('Monitoring unavailable');
            if (!sub) {
                const base64 = key.replace(/-/g, '+').replace(/_/g, '/');
                const applicationServerKey = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
                sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
            }
        }
        if (sub) {
            const response = await fetch('/api/web-push', {
                method: 'POST', keepalive: true,
                headers: { 'Content-Type': 'application/json', 'X-Bussola-Push': '1' },
                body: JSON.stringify({
                    subscription: sub.toJSON(), threshold: getDelayThreshold(), preferences: alertPreferences(), ride,
                    lang: document.documentElement.lang,
                    stops: stops.map(s => ({ id: String(s.id), name: String(s.name || s.id), routes: s.routes }))
                })
            });
            if (!response.ok || !(await response.json()).ok) throw new Error('Registration failed');
            if (!wantsPush) await sub.unsubscribe();
        }
        pushActive = wantsPush;
        if (!wantsPush && !areNotificationsEnabled() && !getMonitoredStops().length) localStorage.removeItem(PUSH_OPT_IN);
        stopDelayMonitoring();
        showPushStatus(wantsPush ? 'active' : null);
    }).catch(() => {
        pushActive = false;
        const enabled = areNotificationsEnabled() && getMonitoredStops().length > 0;
        showPushStatus(enabled || currentRideAlert() ? 'local' : 'retry');
        if (enabled && window.Notification?.permission === 'granted') startDelayMonitoring();
        else stopDelayMonitoring();
    });
    return pushQueue;
}

/** Registra il Service Worker */
async function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return null;

    try {
        const registration = await navigator.serviceWorker.register('/sw.js');
        return registration;
    } catch (error) {
        console.error('Errore registrazione SW:', error);
        return null;
    }
}

/** Richiede il permesso per le notifiche */
async function requestNotificationPermission() {
    if (!('Notification' in window)) return 'denied';

    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied') return 'denied';

    return await Notification.requestPermission();
}

/** Verifica se le notifiche sono abilitate */
function areNotificationsEnabled() {
    return localStorage.getItem(NOTIFICATIONS_ENABLED_KEY) === 'true';
}

/** Imposta lo stato delle notifiche */
function setNotificationsEnabled(enabled) {
    localStorage.setItem(NOTIFICATIONS_ENABLED_KEY, String(enabled));
}

/** Ottiene la soglia di ritardo configurata (in minuti) */
function getDelayThreshold() {
    const val = localStorage.getItem(DELAY_THRESHOLD_KEY);
    return val ? parseInt(val, 10) : 5;
}

/** Imposta la soglia di ritardo (in minuti) */
function setDelayThreshold(minutes) {
    localStorage.setItem(DELAY_THRESHOLD_KEY, String(minutes));
    syncPush();
}

/** Ottiene la lista di fermate monitorate */
function getMonitoredStops() {
    try {
        const data = localStorage.getItem(MONITORED_STOPS_KEY);
        return data ? JSON.parse(data) : [];
    } catch (e) {
        return [];
    }
}

/** Aggiunge una fermata al monitoraggio */
function addMonitoredStop(stopId, stopName, service) {
    const stops = getMonitoredStops();
    if (stops.some(s => String(s.id) === String(stopId))) return syncPush();
    stops.push({ id: stopId, name: stopName, service });
    localStorage.setItem(MONITORED_STOPS_KEY, JSON.stringify(stops));
    syncPush();
}

/** Rimuove una fermata dal monitoraggio */
function saveStopRoutes(stop, routes) {
    const stops = getMonitoredStops();
    const existing = stops.find(s => String(s.id) === String(stop.id));
    if (existing) Object.assign(existing, {routes, service:stop.service});
    else stops.push({id:stop.id, name:stop.name, service:stop.service, routes});
    localStorage.setItem(MONITORED_STOPS_KEY, JSON.stringify(stops));
    try {
        const previous = JSON.parse(sessionStorage.getItem(IMMINENT_STATE_KEY) || '{}');
        delete previous[stop.id];
        sessionStorage.setItem(IMMINENT_STATE_KEY, JSON.stringify(previous));
    } catch { sessionStorage.removeItem(IMMINENT_STATE_KEY); }
    syncPush();
}

function removeMonitoredStop(stopId) {
    const stops = getMonitoredStops().filter(s => String(s.id) !== String(stopId));
    localStorage.setItem(MONITORED_STOPS_KEY, JSON.stringify(stops));
    syncPush();
}

/** Verifica se una fermata è monitorata */
function isStopMonitored(stopId) {
    return getMonitoredStops().some(s => String(s.id) === String(stopId));
}

/** Invia una notifica locale tramite il Service Worker */
async function sendLocalNotification(title, body, tag, stop) {
    if (stop && (pushActive || !areNotificationsEnabled() || !isStopMonitored(stop.id))) return;
    if (!stop && !['trip-proximity', 'trip-alight'].includes(tag)) return;
    if (Notification.permission !== 'granted') return;

    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification(title, {
        body,
        data: stop ? '/aut/stops/stop?' + new URLSearchParams({ id: stop.id, name: stop.name }) : location.href,
        icon: '/pwa/web-app-manifest-192x192.png',
        badge: '/pwa/favicon-96x96.png',
        vibrate: [200, 100, 200],
        tag: tag || 'delay-alert',
        requireInteraction: false
    });
}

const IMMINENT_STATE_KEY = 'imminent_state';
const IMMINENT_THRESHOLD_MIN = 1; // <=1 min (o "departure") = bus imminente

/** Converte il tempo real-time ACTV in minuti ("departure"->0, "5'"->5). */
function notificationMinutes(timeStr) {
    if (timeStr === 'departure') return 0;
    const m = String(timeStr || '').match(/^\s*(\d+)\s*(?:'|min)?\s*$/i);
    return m ? parseInt(m[1], 10) : null;
}

/**
 * Confronta lo stato precedente (mappa "linea|dest" -> minuti) con i passaggi
 * correnti e individua i bus appena partiti: erano imminenti (<=1 min) e ora
 * non ci sono più o il loro orario è "saltato" alla corsa successiva.
 * Funzione pura per testabilità.
 * @returns {{departed: Array<{line:string,dest:string}>, state: Object}}
 */
function detectDepartures(prevState, passages) {
    const current = {};
    (Array.isArray(passages) ? passages : []).forEach(p => {
        if (!p.real) return;
        const min = notificationMinutes(p.time);
        if (min === null) return;
        const line = (p.line || '').split('_')[0];
        const dest = (p.destination || '').trim();
        const key = `${line}|${dest}`;
        if (current[key] === undefined || min < current[key]) current[key] = min;
    });

    const departed = [];
    const prev = prevState || {};
    Object.keys(prev).forEach(key => {
        if (prev[key] > IMMINENT_THRESHOLD_MIN) return; // non era imminente
        const now = current[key];
        if (now === undefined || now > prev[key]) {
            const [line, dest] = key.split('|');
            departed.push({ line, dest });
        }
    });

    return { departed, state: current };
}

/**
 * Controlla i ritardi per le fermate monitorate e notifica i bus appena passati.
 * Usa l'API ACTV real-time e confronta i tempi.
 */
function estimatedDelay(p, schedule, now = new Date()) {
    const wait = notificationMinutes(p.time);
    if (!p.real || wait === null || !p.line || !p.destination) return null;
    const arrival = now.getHours() * 60 + now.getMinutes() + wait;
    const line = value => String(value || '').split('_')[0];
    const dest = value => String(value || '').trim().toLowerCase();
    const offsets = [];
    for (const row of schedule) {
        if (p.trip_id ? String(row.trip_id) !== String(p.trip_id)
            : line(row.line) !== line(p.line) || dest(row.destination) !== dest(p.destination)) continue;
        if (!/^\d{1,2}:\d{2}/.test(row.time)) continue;
        const [h, m] = row.time.split(':').map(Number);
        const delta = (arrival - h * 60 - m + 2160) % 1440 - 720;
        if (Math.abs(delta) <= (p.trip_id ? 120 : 20)) offsets.push(delta);
    }
    // Senza una corrispondenza univoca evitiamo di attribuire il ritardo alla corsa sbagliata.
    return offsets.length === 1 ? offsets[0] : null;
}

async function checkDelays() {
    if (pushActive || !navigator.onLine || !areNotificationsEnabled() || window.Notification?.permission !== 'granted') return;

    const stops = getMonitoredStops();
    const prefs = alertPreferences();
    if (!alertWindowOpen(prefs)) return;
    const threshold = getDelayThreshold();
    const notifiedKey = 'last_notified_delays';

    let lastNotified = {};
    try {
        lastNotified = JSON.parse(sessionStorage.getItem(notifiedKey) || '{}');
    } catch (e) { /* ignore */ }

    let imminentState = {};
    try {
        imminentState = JSON.parse(sessionStorage.getItem(IMMINENT_STATE_KEY) || '{}');
    } catch (e) { /* ignore */ }

    // Resolve older subscriptions without a service from the pier catalog.
    const waterData = stops.some(s => s.service !== 'automobilistico')
        ? await fetch('/api/navigation/alerts', {cache:'no-store'}).then(r => r.ok ? r.json() : null).catch(() => null)
        : null;
    const piers = new Set((waterData?.piers || []).map(String));
    for (const stop of stops) {
        try {
            const ids = String(stop.id).split('-');
            const water = stop.service === 'navigation' || piers.has(ids[0]);
            let data;
            if (water) {
                if (!waterData?.available) continue;
                data = ids.flatMap(id => waterData.passages[id] || []);
            } else {
                const response = await fetch(
                    `https://oraritemporeale.actv.it/aut/backend/passages/${stop.id}-web-aut`,
                    { cache: 'no-cache' }
                );
                if (!response.ok) continue;
                data = await response.json();
            }
            if (!Array.isArray(data) || !isStopMonitored(stop.id)) continue;
            const passages = data.filter(p => matchesAlert(p, prefs, stop.routes));

            const schedule = water ? [] : await fetch('/api/gtfs-passages?return=true&stop=' + encodeURIComponent(stop.id),
                { cache: 'no-cache' }).then(r => r.ok ? r.json() : []).catch(() => []);
            for (const p of passages) {
                const wait = notificationMinutes(p.time);
                const arrivalKey = 'arrival_' + stop.id + '_' + p.line + '_' + p.destination;
                if (p.real && wait > 0 && wait <= prefs.arrival && Date.now() - (lastNotified[arrivalKey] || 0) > prefs.arrival * 60000) {
                    const line = String(p.line || '').split('_')[0];
                    await sendLocalNotification((water ? actvT('alerts.water') + ' ' : '') + line + ' → ' + p.destination,
                        stop.name + ' · ' + actvT('profile.soon', 'tra {min} min', {min:wait}), arrivalKey, stop);
                    lastNotified[arrivalKey] = Date.now();
                }
                const delayMin = water ? p.delay : estimatedDelay(p, Array.isArray(schedule) ? schedule : []);
                if (delayMin !== null && delayMin >= threshold) {
                    const notifKey = `${stop.id}_${p.line}_${p.destination}`;
                    const lastTime = lastNotified[notifKey];

                    if (!lastTime || (Date.now() - lastTime) > 300000) {
                        const lineName = (p.line || '').split('_')[0];
                        await sendLocalNotification(
                            `${water ? actvT('alerts.waterDelay') : actvT('js.notif.delayTitle','Ritardo Linea')} ${lineName}`,
                            actvT('js.notif.delayBody','{line} verso {dest} - ritardo {min} min (fermata {stop})',{line:lineName,dest:p.destination,min:delayMin,stop:stop.name}),
                            notifKey, stop
                        );
                        lastNotified[notifKey] = Date.now();
                    }
                }
            }

            // ── Notifiche "bus passato" ──
            // Al primo giro lo stato precedente è assente: nessuna falsa notifica.
            const previous = imminentState[stop.id];
            const hadState = previous && Date.now() - previous.timestamp < 2 * CHECK_INTERVAL;
            const { departed, state } = detectDepartures(hadState ? previous.values : null, passages);
            imminentState[stop.id] = { timestamp: Date.now(), values: state };

            if (hadState && prefs.passed) {
                for (const d of departed) {
                    await sendLocalNotification(
                        water ? actvT('alerts.waterPassed') : actvT('js.notif.busPassed','Bus passato'),
                        water ? actvT('alerts.waterBody',{line:d.line,dest:d.dest,stop:stop.name}) : actvT('js.notif.passed','Il bus {line} verso {dest} è appena passato a {stop}',{line:d.line,dest:d.dest,stop:stop.name}),
                        `passed_${stop.id}_${d.line}_${d.dest}`, stop
                    );
                }
            }
        } catch (error) {
            console.warn(`Errore check ritardi per ${stop.id}:`, error);
        }
    }

    sessionStorage.setItem(notifiedKey, JSON.stringify(lastNotified));
    sessionStorage.setItem(IMMINENT_STATE_KEY, JSON.stringify(imminentState));
}

/** Avvia il monitoraggio periodico dei ritardi */
function startDelayMonitoring() {
    if (checkIntervalId) return;
    if (!areNotificationsEnabled()) return;

    let pending = false;
    const poll = async () => {
        if (pending) return;
        pending = true;
        try { await checkDelays(); }
        finally { pending = false; }
    };
    // Lascia al chiamante il tempo di registrare la prima fermata.
    setTimeout(poll, 0);
    checkIntervalId = setInterval(poll, CHECK_INTERVAL);
}

/** Ferma il monitoraggio periodico */
function stopDelayMonitoring() {
    if (checkIntervalId) {
        clearInterval(checkIntervalId);
        checkIntervalId = null;
    }
}

/**
 * Abilita/disabilita le notifiche.
 * Se si abilita, richiede il permesso e avvia il monitoraggio.
 */
async function toggleNotifications() {
    if (areNotificationsEnabled()) {
        setNotificationsEnabled(false);
        stopDelayMonitoring();
        await syncPush();
        return false;
    }

    return enableNotifications();
}

async function enableNotifications() {
    const supported = 'Notification' in window && 'serviceWorker' in navigator;
    const permission = supported && await requestNotificationPermission().catch(() => 'denied');
    if (permission !== 'granted') {
        const message = supported
            ? actvT('js.notif.blocked', 'Consenti le notifiche nelle impostazioni del sito e riprova.')
            : actvT('js.notif.unsupported', 'Questo browser non supporta le notifiche.');
        if (window.actvAlert) window.actvAlert(message);
        else window.alert(message);
        return false;
    }

    setNotificationsEnabled(true);
    localStorage.setItem(PUSH_OPT_IN, '1');
    return true;
}

/** Inizializzazione automatica al caricamento */
async function initNotifications() {
    await registerServiceWorker();
    if (localStorage.getItem(PUSH_OPT_IN)) {
        await syncPush();
    } else if (areNotificationsEnabled() && window.Notification?.permission === 'granted' && 'serviceWorker' in navigator) {
        startDelayMonitoring();
    }
    window.addEventListener('online', syncPush);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && !pushActive) syncPush();
    });
    window.addEventListener('storage', e => {
        if ([MONITORED_STOPS_KEY, DELAY_THRESHOLD_KEY, 'alert_preferences', 'ride_alert'].includes(e.key)) syncPush();
    });
}

// Auto-init quando il DOM è pronto
if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', initNotifications);
}

// Export per Jest
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        areNotificationsEnabled, setNotificationsEnabled,
        getDelayThreshold, setDelayThreshold,
        getMonitoredStops, addMonitoredStop, saveStopRoutes, removeMonitoredStop, isStopMonitored,
        checkDelays, toggleNotifications, detectDepartures, passageMinutes: notificationMinutes, estimatedDelay, enableNotifications, syncPush, matchesAlert, alertWindowOpen, alertPreferences
    };
}
