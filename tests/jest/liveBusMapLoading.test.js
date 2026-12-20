const fs = require('fs');
const vm = require('vm');
const source = fs.readFileSync(require.resolve('../../public/js/liveBusMap'), 'utf8');
const view = fs.readFileSync(require.resolve('../../app/views/common/mapVehicles.php'), 'utf8');
let context, active, initialize, created, motionCalls;

beforeEach(() => {
    document.documentElement.innerHTML = view.replace(/<\?php[\s\S]*?\?>/g, '').replace(/<script[\s\S]*?<\/script>/g, '');
    localStorage.clear();
    localStorage.setItem('actv-live-map-service', 'automobilistico');
    active = new Set();
    created = [];
    motionCalls = [];
    const map = { setView() { return this; }, on() {}, removeLayer(layer) { active.delete(layer); }, getBounds: () => ({ contains: () => true }), latLngToLayerPoint: latlng => ({ x: latlng.lng * 100000, y: latlng.lat * 100000 }) };
    context = vm.createContext({
        document: new Proxy(document, { get(target, key) {
            if (key === 'addEventListener') return (event, callback) => { if (event === 'DOMContentLoaded') initialize = callback; };
            const value = target[key]; return typeof value === 'function' ? value.bind(target) : value;
        } }),
        window, localStorage, URLSearchParams, Date, AbortController, console, actvT,
        setInterval: jest.fn(), clearInterval: jest.fn(), setTimeout, clearTimeout,
        fetch: jest.fn(),
        ACTVVehicleMotion: { createController: () => ({
            move(marker, target, options) { motionCalls.push([marker, target, options]); marker.setLatLng?.(target); },
            cancel() {}, cancelAll() {}
        }) },
        L: {
            map: () => map, tileLayer: () => ({ addTo() {} }), divIcon: options => options,
            marker: (point, options) => {
                const marker = { point: [...point], options, popup: '',
                    addTo() { active.add(this); return this; },
                    bindPopup(html) { this.popup = html; return this; }, on() {}, getElement: () => null,
                    setLatLng(point) { this.point = [...point]; return this; },
                    getLatLng() { return { lat: this.point[0], lng: this.point[1] }; }
                };
                created.push(marker);
                return marker;
            }
        }
    });
    window.history.replaceState({}, '', '/live-map');
    vm.runInContext(source, context);
});

const settle = async () => { for (let i=0; i<40; i++) await Promise.resolve(); };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const response = data => ({ ok: true, json: async () => data });
const gps = (id, extra={}) => ({ vehicle_id:id, route_id:'6', route_short_name:'6', trip_id:'t1', vehicle_position:{lat:45,lon:12}, position_timestamp:Date.now()/1000, ...extra });

test('carica due mezzi della stessa linea senza trip e rimuove quelli scomparsi al refresh', async () => {
    context.fetch.mockResolvedValue(response({ vehicles: [gps('A',{trip_id:''}), gps('B',{trip_id:''})] }));
    initialize(); await settle();
    expect(active.size).toBe(2);
    expect([...active].map(marker => marker.point)).toEqual([[45, 12], [45, 12]]);
    expect(document.getElementById('counter-text').textContent).toContain('2 bus realtime');
    context.fetch.mockResolvedValue(response({ vehicles: [gps('B',{trip_id:''})] }));
    document.getElementById('btn-refresh').click(); await settle();
    expect(active.size).toBe(1);
});

test('riusa il marker dello stesso veicolo e gli passa la nuova posizione interpolata', async () => {
    context.fetch.mockResolvedValue(response({ vehicles: [gps('A', { vehicle_position: { lat: 45, lon: 12 } })] }));
    initialize(); await settle();
    expect(created).toHaveLength(1);
    const marker = created[0];
    motionCalls.length = 0;

    context.fetch.mockResolvedValue(response({ vehicles: [gps('A', { vehicle_position: { lat: 45.001, lon: 12.001 } })] }));
    document.getElementById('btn-refresh').click(); await settle();

    expect(created).toHaveLength(1);
    expect(motionCalls.some(([m, target]) => m === marker && target[0] === 45.001 && target[1] === 12.001)).toBe(true);
    expect(marker.point).toEqual([45.001, 12.001]);
});

test('usa la geometria della corsa esatta e la scarta al cambio di corsa', async () => {
    const geometry = [{lat:45,lng:12}, {lat:45.001,lng:12}, {lat:45.001,lng:12.001}];
    let vehicle = gps('A');
    context.fetch.mockImplementation(async url => response(url.includes('/api/lines-shapes')
        ? [{trip_id:'t1', shape:geometry}]
        : {vehicles:[vehicle]}));
    initialize(); await settle();
    const refresh = async () => {
        document.getElementById('btn-refresh').click();
        await settle();
    };
    await refresh();
    expect(motionCalls).toHaveLength(0);
    vehicle = gps('A', {vehicle_position:{lat:45.001,lon:12.001}});
    await refresh();
    expect(motionCalls[0][2]).toMatchObject({geometry, requireGeometry:true});
    vehicle = gps('A', {trip_id:'t2', vehicle_position:{lat:45.002,lon:12.002}});
    await refresh();
    expect(motionCalls[1][2]).toMatchObject({geometry:null, requireGeometry:true});
});

test.each(['empty', 'offline'])('usa posizioni esplicitamente stimate quando il feed è %s', async mode => {
    context.fetch.mockImplementation(async url => {
        if (url.includes('/api/realtime/vehicles')) {
            if (mode === 'offline') throw new Error('offline');
            return response({ vehicles: [] });
        }
        if (url === '/api/gtfs-bnr') return response({ time:'23:55:00', buses:[{trip_id:'t1',route_short_name:'6',route_id:'r6',trip_headsign:'B'}] });
        if (url.includes('/api/bus-position')) return response({ shape:[],stops:[
            { stop_id:'1',stop_name:'A',arrival_time:'23:50:00',stop_lat:45,stop_lon:12,data_url:null },
            { stop_id:'2',stop_name:'B',arrival_time:'24:10:00',stop_lat:46,stop_lon:13,data_url:null }
        ] });
        return response([]);
    });
    initialize(); await settle();
    await wait(3200); await settle();
    expect(active.size).toBe(1);
    expect([...active][0].point[0]).toBeCloseTo(45);
    expect(document.getElementById('counter-text').textContent).toContain('posizione stimata');
    expect([...active][0].options.icon.html).toContain('scheduled');
});

test('azzera i marker se falliscono sia il feed sia il fallback', async () => {
    context.fetch.mockResolvedValue(response({ vehicles:[gps('A')] }));
    initialize(); await settle();
    expect(active.size).toBe(1);
    context.fetch.mockRejectedValue(new Error('offline'));
    document.getElementById('btn-refresh').click(); await wait(3200); await settle();
    expect(active.size).toBe(0);
    expect(document.getElementById('counter-text').textContent).toBe('Errore di caricamento');
});

test('ricerca multipla e switch filtrano i marker realtime e salvano le preferenze', async () => {
    context.fetch.mockResolvedValue(response({vehicles:[gps('A',{route_short_name:'5E'}),gps('B',{route_short_name:'21'}),gps('C',{route_short_name:'121'})]}));
    initialize(); await settle();
    const input = document.getElementById('filter-input');
    input.value = '5E, 21';
    input.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter'})); await settle();
    expect(active.size).toBe(2);
    document.getElementById('search-field-line').click(); await settle();
    expect(active.size).toBe(0);
    expect(JSON.parse(localStorage.getItem('actv-live-map-search-fields')).line).toBe(false);
});

test('bus e vaporetto si attivano insieme e mantengono almeno un servizio', async () => {
    context.fetch.mockResolvedValue(response({vehicles:[]}));
    initialize(); await settle();
    const bus = document.querySelector('[data-service="automobilistico"]');
    const boat = document.querySelector('[data-service="navigation"]');
    expect(bus.getAttribute('aria-pressed')).toBe('true');
    expect(boat.getAttribute('aria-pressed')).toBe('false');
    boat.click(); await settle();
    expect(bus.getAttribute('aria-pressed')).toBe('true');
    expect(boat.getAttribute('aria-pressed')).toBe('true');
    bus.click(); await settle();
    expect(localStorage.getItem('actv-live-map-service')).toBe('navigation');
    boat.click(); await settle();
    expect(boat.getAttribute('aria-pressed')).toBe('true');
});

test('cronologia confermata, richiamabile, rimovibile e svuotabile senza perdere la ricerca', async () => {
    context.fetch.mockResolvedValue(response({vehicles:[gps('A')]}));
    initialize(); await settle();
    const input = document.getElementById('filter-input');
    for (const query of ['5E, 21', '6']) {
        input.value=query;
        input.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter'})); await settle();
    }
    document.getElementById('btn-search-history').click();
    expect(document.getElementById('btn-search-history').getAttribute('aria-expanded')).toBe('true');
    document.querySelector('[data-query="5E, 21"]').click(); await settle();
    expect(input.value).toBe('5E, 21');
    document.querySelector('[data-remove-history="0"]').click();
    expect(JSON.parse(localStorage.getItem('actv-live-map-search-history'))).toEqual(['6']);
    document.querySelector('[data-clear-history]').click();
    expect(document.querySelector('.search-history-empty')).not.toBeNull();
    expect(input.value).toBe('5E, 21');
});

test('impostazioni e cronologia si escludono e N/D è un interruttore persistente', async () => {
    context.fetch.mockResolvedValue(response({vehicles:[gps('A',{route_short_name:'',route_id:''})]}));
    initialize(); await settle();
    expect(active.size).toBe(0);
    document.getElementById('btn-map-settings').click();
    expect(document.getElementById('map-settings-panel').classList.contains('hidden')).toBe(false);
    document.getElementById('btn-toggle-nd').click(); await settle();
    expect(active.size).toBe(1);
    expect(localStorage.getItem('actv-live-map-hide-nd')).toBe('false');
    document.getElementById('btn-search-history').click();
    expect(document.getElementById('map-settings-panel').classList.contains('hidden')).toBe(true);
});

test('la stessa ricerca multipla e i campi si applicano anche ai vaporetti', async () => {
    localStorage.setItem('actv-live-map-service', 'navigation');
    // Il valore del servizio viene letto quando si inizializza la pagina.
    context.fetch.mockImplementation(async url => {
        if (url === '/api/navigation/vehicles') return response([gps('boat-A',{route_short_name:'5E'}),gps('boat-B',{route_short_name:'21'}),gps('boat-C',{route_short_name:'121'})]);
        if (url.includes('/api/realtime/vehicles')) return response({vehicles:[]});
        return response([]);
    });
    initialize(); await settle();
    const input=document.getElementById('filter-input');
    input.value='5E, 21';
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'})); await settle();
    expect(active.size).toBe(2);
    document.getElementById('search-field-line').click(); await settle();
    expect(active.size).toBe(0);
});

test('mostra le ultime posizioni note dei vaporetti quando il feed e fermo', async () => {
    localStorage.setItem('actv-live-map-service', 'navigation');
    const observedAt = Date.now() / 1000 - 300;
    context.fetch.mockImplementation(async url => {
        if (url === '/api/navigation/vehicles') return response([gps('boat-stale', { stale: true, position_timestamp: observedAt })]);
        if (url.includes('/api/realtime/vehicles')) return response({ vehicles: [] });
        return response([]);
    });
    initialize(); await settle();
    expect(active.size).toBe(1);
    expect([...active][0].popup).toContain('Ultima posizione nota');
});
