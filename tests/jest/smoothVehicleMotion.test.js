const { createController, cleanRoute } = require('../../public/js/smoothVehicleMotion');

function createHarness() {
    let now = 0;
    let frame = null;
    const controller = createController({
        now: () => now,
        requestAnimationFrame: callback => { frame = callback; return 1; },
        cancelAnimationFrame: () => { frame = null; },
        reducedMotion: () => false
    });
    const positions = [];
    const marker = {
        point: [45, 12],
        getLatLng() { return { lat: this.point[0], lng: this.point[1] }; },
        setLatLng(point) { this.point = [...point]; positions.push([...point]); }
    };
    return {
        controller,
        marker,
        positions,
        setNow(value) { now = value; },
        step(value) {
            if (value != null) now = value;
            const callback = frame;
            frame = null;
            callback?.();
        }
    };
}

test('interpola linearmente dalla posizione corrente a quella nuova', () => {
    const h = createHarness();
    h.controller.move(h.marker, [45.001, 12.001], { duration: 1000 });
    h.step(500);
    expect(h.marker.point[0]).toBeCloseTo(45.0005);
    expect(h.marker.point[1]).toBeCloseTo(12.0005);
    h.step(1000);
    expect(h.marker.point[0]).toBeCloseTo(45.001);
    expect(h.marker.point[1]).toBeCloseTo(12.001);
    expect(h.controller.isAnimating(h.marker)).toBe(false);
});

test('un nuovo campione riparte dalla posizione visibile senza saltare al vecchio punto di partenza', () => {
    const h = createHarness();
    h.controller.move(h.marker, [45.002, 12], { duration: 1000 });
    h.step(500);
    const visibleLat = h.marker.point[0];
    expect(visibleLat).toBeCloseTo(45.001);

    h.controller.move(h.marker, [45.004, 12], { duration: 1000 });
    expect(h.marker.point[0]).toBeCloseTo(visibleLat);
    h.step(1000);
    expect(h.marker.point[0]).toBeCloseTo(45.0025);
    h.step(1500);
    expect(h.marker.point[0]).toBeCloseTo(45.004);
});

test('rispetta la deadline residua del ciclo di aggiornamento', () => {
    const h = createHarness();
    h.controller.move(h.marker, [45.001, 12.001], { deadline: 800 });
    h.step(400);
    expect(h.marker.point[0]).toBeCloseTo(45.0005);
    h.step(800);
    expect(h.marker.point[0]).toBeCloseTo(45.001);
});

test('con movimento ridotto aggiorna subito la posizione', () => {
    let now = 0;
    const controller = createController({ now: () => now, reducedMotion: () => true });
    const marker = {
        point: [45, 12],
        getLatLng() { return { lat: this.point[0], lng: this.point[1] }; },
        setLatLng(point) { this.point = [...point]; }
    };
    controller.move(marker, [45.001, 12.001], { duration: 1000 });
    expect(marker.point).toEqual([45.001, 12.001]);
    expect(controller.isAnimating(marker)).toBe(false);
});

test('segue le curve della geometria invece di tagliare attraverso gli isolati', () => {
    const h = createHarness();
    h.controller.move(h.marker, [45.001, 12.001], {
        duration: 1000,
        requireGeometry: true,
        geometry: [[45, 12], [45.001, 12], [45.001, 12.001]]
    });
    h.step(500);
    expect(h.marker.point[1]).toBeCloseTo(12, 6);
    expect(h.marker.point[0]).toBeGreaterThan(45.0008);
    h.step(1000);
    expect(h.marker.point[0]).toBeCloseTo(45.001);
    expect(h.marker.point[1]).toBeCloseTo(12.001);
});

test.each([undefined, [[45, 13], [45.001, 13]], [[45.001, 12.001], [45, 12]]])(
    'scivola in linea retta invece di scattare con geometria assente o incompatibile (%j)',
    geometry => {
        const h = createHarness();
        h.controller.move(h.marker, [45.001, 12.001], { duration: 1000, geometry, requireGeometry: true });
        h.step(500);
        expect(h.marker.point[0]).toBeCloseTo(45.0005);
        expect(h.marker.point[1]).toBeCloseTo(12.0005);
        h.step(1000);
        expect(h.marker.point).toEqual([45.001, 12.001]);
        expect(h.controller.isAnimating(h.marker)).toBe(false);
    }
);

test('scatta subito quando il nuovo rilevamento e\' lontanissimo dalla posizione attuale', () => {
    const h = createHarness();
    h.controller.move(h.marker, [45.2, 12.2], {
        duration: 1000,
        requireGeometry: true,
        geometry: [[45, 12], [45.001, 12], [45.001, 12.001]]
    });
    h.step(1);
    expect(h.marker.point).toEqual([45.2, 12.2]);
    expect(h.controller.isAnimating(h.marker)).toBe(false);
});

test('riproietta la partenza quando il traguardo resta su un ramo precedente del tracciato', () => {
    // Andata a lng=12, ritorno a lng=12.0003 (~24m piu' a est): la posizione
    // corrente e' piu' vicina al ramo di ritorno, ma il rilevamento e' sull'andata.
    const geometry = [
        [45, 12], [45.002, 12],
        [45.002, 12.0003], [45, 12.0003]
    ];
    const h = createHarness();
    h.marker.setLatLng([45.001, 12.00025]);
    h.controller.move(h.marker, [45.0015, 12], { duration: 1000, geometry, requireGeometry: true });
    h.step(1000);
    expect(h.marker.point).toEqual([45.0015, 12]);
    expect(h.controller.isAnimating(h.marker)).toBe(false);
});

test('non salta sul ramo parallelo quando il percorso ripassa sulla stessa strada', () => {
    // Andata a lng=12, ritorno a lng=12.0003 (~23m piu' a est): stessa strada.
    const geometry = [
        [45, 12], [45.002, 12],
        [45.002, 12.0003], [45, 12.0003]
    ];
    const h = createHarness();
    h.controller.move(h.marker, [45.001, 12], { duration: 1000, geometry, requireGeometry: true });
    h.step(1000);
    expect(h.marker.point).toEqual([45.001, 12]);
    // Simula un rilevamento rumoroso piu' vicino al ramo di ritorno.
    h.marker.setLatLng([45.001, 12.0002]);
    h.controller.move(h.marker, [45.0015, 12], { duration: 1000, geometry, requireGeometry: true });
    h.step(1500);
    // Senza continuita' il marker correrebbe sul ramo di ritorno (lng ~12.0003).
    expect(h.marker.point[1]).toBeLessThan(12.0001);
    h.step(2000);
    expect(h.marker.point).toEqual([45.0015, 12]);
});

test('rimuove una breve deviazione che torna sullo stesso tratto preservando il resto', () => {
    const route = [[45,12], [45.0002,12], [45.0002,12.00025], [45.0002,12.00001], [45.0004,12]];
    const cleaned = cleanRoute(route);
    expect(cleaned).toHaveLength(3);
    expect(cleaned.at(-1)).toEqual({ lat: 45.0004, lng: 12 });
    expect(cleanRoute([[45,12], [45.001,12], [45.001,12.0003], [45,12.0003]])).toHaveLength(4);
});

test('ripulisce il ritorno ripetuto a Robegano Monte Grappa sulla 5E', () => {
    const points = [
        [45.543575, 12.111725], [45.543591, 12.111656],
        [45.543739, 12.110619], [45.543587, 12.111623],
        [45.543739, 12.110619], [45.543591, 12.111656],
        [45.543591, 12.111656], [45.543739, 12.110619],
        [45.543766, 12.110472]
    ];
    const result = cleanRoute(points);
    expect(result.some(p => p.lat === 45.543587)).toBe(false);
    expect(result.filter(p => p.lat === 45.543739)).toHaveLength(1);
    expect(result.at(-1)).toEqual({lat:45.543766, lng:12.110472});
});
