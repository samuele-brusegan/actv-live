/**
 * Test per notifications.js
 * Funzioni testate: gestione preferenze notifiche, fermate monitorate, soglia ritardo
 */

const {
    areNotificationsEnabled, setNotificationsEnabled,
    getDelayThreshold, setDelayThreshold,
    getMonitoredStops, addMonitoredStop, removeMonitoredStop, isStopMonitored,
    detectDepartures, passageMinutes
} = require('../../public/js/notifications');

describe('passageMinutes', () => {
    test('"departure" vale 0', () => expect(passageMinutes('departure')).toBe(0));
    test('"5\'" vale 5', () => expect(passageMinutes("5'")).toBe(5));
    test('"12 min" vale 12', () => expect(passageMinutes('12 min')).toBe(12));
    test('valore non parsabile -> null', () => expect(passageMinutes('--')).toBeNull());
});

describe('detectDepartures (bus passato)', () => {
    test('nessuna partenza al primo confronto senza stato precedente', () => {
        const passages = [{ real: true, line: '2_US', destination: 'Mestre', time: '1\'' }];
        const { departed, state } = detectDepartures(undefined, passages);
        expect(departed).toHaveLength(0);
        expect(state['2|Mestre']).toBe(1);
    });

    test('rileva il bus partito quando l\'orario salta alla corsa successiva', () => {
        const prev = { '2|Mestre': 1 };
        const passages = [{ real: true, line: '2_US', destination: 'Mestre', time: '11\'' }];
        const { departed } = detectDepartures(prev, passages);
        expect(departed).toEqual([{ line: '2', dest: 'Mestre' }]);
    });

    test('rileva il bus partito quando sparisce dalla lista', () => {
        const prev = { '5|Marghera': 0 };
        const { departed } = detectDepartures(prev, []);
        expect(departed).toEqual([{ line: '5', dest: 'Marghera' }]);
    });

    test('nessuna partenza se il bus non era imminente', () => {
        const prev = { '2|Mestre': 8 };
        const passages = [{ real: true, line: '2_US', destination: 'Mestre', time: '15\'' }];
        const { departed } = detectDepartures(prev, passages);
        expect(departed).toHaveLength(0);
    });

    test('ignora i passaggi non real-time', () => {
        const { state } = detectDepartures({}, [{ real: false, line: '2', destination: 'Mestre', time: '10:05' }]);
        expect(Object.keys(state)).toHaveLength(0);
    });
});

beforeEach(() => {
    localStorage.clear();
});

describe('areNotificationsEnabled / setNotificationsEnabled', () => {
    test('default disabilitato', () => {
        expect(areNotificationsEnabled()).toBe(false);
    });

    test('abilita notifiche', () => {
        setNotificationsEnabled(true);
        expect(areNotificationsEnabled()).toBe(true);
    });

    test('disabilita notifiche', () => {
        setNotificationsEnabled(true);
        setNotificationsEnabled(false);
        expect(areNotificationsEnabled()).toBe(false);
    });
});

describe('getDelayThreshold / setDelayThreshold', () => {
    test('default 5 minuti', () => {
        expect(getDelayThreshold()).toBe(5);
    });

    test('imposta soglia personalizzata', () => {
        setDelayThreshold(10);
        expect(getDelayThreshold()).toBe(10);
    });

    test('imposta soglia 3 minuti', () => {
        setDelayThreshold(3);
        expect(getDelayThreshold()).toBe(3);
    });
});

describe('getMonitoredStops', () => {
    test('default lista vuota', () => {
        expect(getMonitoredStops()).toEqual([]);
    });

    test('ritorna fermate monitorate', () => {
        const stops = [{ id: '4825', name: 'Piazzale Roma' }];
        localStorage.setItem('monitored_stops', JSON.stringify(stops));
        expect(getMonitoredStops()).toEqual(stops);
    });

    test('gestisce JSON corrotto', () => {
        localStorage.setItem('monitored_stops', 'broken{{{');
        expect(getMonitoredStops()).toEqual([]);
    });
});

describe('addMonitoredStop / removeMonitoredStop', () => {
    test('aggiunge fermata', () => {
        addMonitoredStop('4825', 'Piazzale Roma');
        expect(getMonitoredStops()).toHaveLength(1);
        expect(getMonitoredStops()[0].id).toBe('4825');
    });

    test('non duplica fermata', () => {
        addMonitoredStop('4825', 'Piazzale Roma');
        addMonitoredStop('4825', 'Piazzale Roma');
        expect(getMonitoredStops()).toHaveLength(1);
    });

    test('aggiunge fermate multiple', () => {
        addMonitoredStop('4825', 'Piazzale Roma');
        addMonitoredStop('611', 'Giovannacci');
        expect(getMonitoredStops()).toHaveLength(2);
    });

    test('rimuove fermata', () => {
        addMonitoredStop('4825', 'Piazzale Roma');
        addMonitoredStop('611', 'Giovannacci');
        removeMonitoredStop('4825');
        expect(getMonitoredStops()).toHaveLength(1);
        expect(getMonitoredStops()[0].id).toBe('611');
    });
});

describe('isStopMonitored', () => {
    test('ritorna false se non monitorata', () => {
        expect(isStopMonitored('4825')).toBe(false);
    });

    test('ritorna true se monitorata', () => {
        addMonitoredStop('4825', 'Piazzale Roma');
        expect(isStopMonitored('4825')).toBe(true);
    });

    test('ritorna false dopo rimozione', () => {
        addMonitoredStop('4825', 'Piazzale Roma');
        removeMonitoredStop('4825');
        expect(isStopMonitored('4825')).toBe(false);
    });
});

describe('ritardi stimati', () => {
    const { estimatedDelay } = require('../../public/js/notifications');
    const bus = { real: true, line: '2_US', destination: 'Mestre', time: "12'" };
    const now = new Date(2026, 11, 12, 23, 55);
    const scheduled = { line: '2', destination: 'Mestre', time: '00:02' };
    test('a mezzanotte 12 minuti di attesa possono corrispondere a 5 di ritardo', () => {
        expect(estimatedDelay(bus, [scheduled], now)).toBe(5);
        expect(estimatedDelay(bus, [{ ...scheduled, time: '24:07' }], now)).toBe(0);
    });
    test('nessun avviso senza orario o con più corse compatibili', () => {
        expect(estimatedDelay(bus, [], now)).toBeNull();
        expect(estimatedDelay(bus, [scheduled, { ...scheduled, time: '00:12' }], now)).toBeNull();
        expect(passageMinutes('12:45')).toBeNull();
    });
    test('una fermata con ID numerico e testuale si gestisce una volta sola', () => {
        addMonitoredStop(12, 'A');
        addMonitoredStop('12', 'A');
        addMonitoredStop('13', 'B');
        expect(getMonitoredStops()).toHaveLength(2);
        removeMonitoredStop('12');
        expect(getMonitoredStops()).toEqual([{ id: '13', name: 'B' }]);
    });
});

test('abilitare una seconda fermata mantiene attive le notifiche della prima', async () => {
    const { enableNotifications, toggleNotifications } = require('../../public/js/notifications');
    jest.useFakeTimers();
    window.Notification = { permission: 'granted' };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {} });
    try {
        expect(await enableNotifications()).toBe(true);
        addMonitoredStop('1', 'A');
        expect(await enableNotifications()).toBe(true);
        addMonitoredStop('2', 'B');
        expect(areNotificationsEnabled()).toBe(true);
        expect(getMonitoredStops()).toHaveLength(2);
    } finally {
        await toggleNotifications();
        delete window.Notification;
        delete navigator.serviceWorker;
        jest.useRealTimers();
    }
});

test('Web Push sincronizza soglia e fermate e revoca solo dopo l’ultima rimozione', async () => {
    const { enableNotifications, syncPush } = require('../../public/js/notifications');
    const originalFetch = global.fetch;
    const saved = [];
    global.fetch = jest.fn(async (_, options) => {
        if (options.method === 'POST') saved.push(JSON.parse(options.body));
        return { ok: true, json: async () => ({ ok: true, key: 'BAAA' }) };
    });
    const sub = { toJSON: () => ({ endpoint: 'https://example.test' }), unsubscribe: jest.fn() };
    const manager = { getSubscription: jest.fn().mockResolvedValueOnce(null).mockResolvedValue(sub),
        subscribe: jest.fn().mockResolvedValue(sub) };
    window.Notification = { permission: 'granted' };
    window.PushManager = function () {};
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
        getRegistration: async () => ({ active: true, pushManager: manager })
    } });
    document.body.innerHTML = '<div id="push-status"></div>';
    try {
        await enableNotifications();
        addMonitoredStop('12', 'Mestre');
        await syncPush();
        expect(manager.subscribe).toHaveBeenCalledTimes(1);
        expect(document.getElementById('push-status').textContent).toContain('chiusa');
        addMonitoredStop('13', 'Venezia');
        setDelayThreshold(10);
        removeMonitoredStop('12');
        await syncPush();
        expect(saved.at(-1)).toMatchObject({ threshold: 10, stops: [{ id: '13', name: 'Venezia' }] });
        expect(sub.unsubscribe).not.toHaveBeenCalled();
        removeMonitoredStop('13');
        await syncPush();
        expect(saved.at(-1).stops).toEqual([]);
        expect(sub.unsubscribe).toHaveBeenCalled();
    } finally {
        global.fetch = originalFetch;
        delete window.Notification;
        delete window.PushManager;
        delete navigator.serviceWorker;
    }
});

test('gli avvisi locali rispettano la linea, la destinazione e le fasce notturne di Venezia', () => {
    const { matchesAlert, alertWindowOpen, alertPreferences } = require('../../public/js/notifications');
    const prefs = { ...alertPreferences(), lines:'2, 4L', direction:'Venez', from:'21:00', to:'02:00', days:[1] };
    expect(matchesAlert({line:'4l_US',destination:'VENEZIA'}, prefs)).toBe(true);
    expect(matchesAlert({line:'42_US',destination:'Venezia'}, prefs)).toBe(false);
    expect(matchesAlert({line:'2_US',destination:'Mestre'}, prefs)).toBe(false);
    expect(alertWindowOpen(prefs, new Date('2026-12-14T23:20:00Z'))).toBe(true);
    expect(alertWindowOpen(prefs, new Date('2026-12-15T01:00:00Z'))).toBe(false);
});

test('le tratte salvate separano le direzioni e sostituiscono il vecchio filtro solo per quella fermata', () => {
    const {matchesAlert, saveStopRoutes, alertPreferences} = require('../../public/js/notifications');
    const prefs = {...alertPreferences(),lines:'2',direction:'Mestre'};
    const routes = [{line:'43',dest:'VENEZIA'},{line:'31H',dest:'Ospedale'}];
    const passage = {line:'43_UM',destination:'Venezia'};
    expect(matchesAlert(passage,prefs)).toBe(false);
    expect(matchesAlert(passage,prefs,routes)).toBe(true);
    expect(matchesAlert({...passage,destination:'Ospedale'},prefs,routes)).toBe(false);
    expect(matchesAlert(passage,prefs,[])).toBe(true);
    saveStopRoutes({id:'4-1004',name:'Torino Rossetto'},routes);
    saveStopRoutes({id:'4-1004',name:'Torino Rossetto'},routes.slice(0,1));
    expect(getMonitoredStops()).toEqual([{id:'4-1004',name:'Torino Rossetto',routes:[routes[0]]}]);
});

test('gli avvisi locali dei vaporetti usano il ritardo ACTV e il pontile selezionato', async () => {
    const {checkDelays} = require('../../public/js/notifications');
    const original = global.fetch;
    const showNotification = jest.fn();
    window.Notification = {permission:'granted'};
    Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{ready:Promise.resolve({showNotification})}});
    setNotificationsEnabled(true);
    sessionStorage.clear();
    localStorage.setItem('monitored_stops',JSON.stringify([{id:'5030',name:'P.le Roma F',service:'navigation',
        routes:[{line:'1',dest:'Lido D'}]}]));
    localStorage.setItem('alert_preferences',JSON.stringify({arrival:5}));
    const row = {line:'1',destination:'Lido D',delay:8,time:'3',real:true};
    global.fetch = jest.fn(async () => ({ok:true,json:async()=>({available:true,piers:[5030],
        passages:{5030:[row,{...row,destination:'Rialto'}]}})}));
    try {
        await checkDelays();
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(global.fetch.mock.calls[0][0]).toBe('/api/navigation/alerts');
        expect(showNotification).toHaveBeenCalledTimes(2);
        expect(showNotification.mock.calls[0][0]).toContain('1 → Lido D');
    } finally {
        global.fetch = original;
        delete window.Notification;
        delete navigator.serviceWorker;
    }
});
