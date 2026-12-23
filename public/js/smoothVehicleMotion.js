(function (global) {
    function fallbackNow() {
        return global.performance?.now?.() ?? Date.now();
    }

    function normalizeLatLng(value) {
        const lat = Array.isArray(value) ? Number(value[0]) : Number(value?.lat);
        const lng = Array.isArray(value) ? Number(value[1]) : Number(value?.lng ?? value?.lon);
        return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
    }

    // Elimina solo brevi tratti che tornano quasi esattamente sul punto
    // di partenza, tipici degli instradamenti forzati su una fermata.
    function cleanRoute(geometry) {
        const points = (Array.isArray(geometry) ? geometry : []).map(normalizeLatLng).filter(Boolean);
        if (points.length < 3) return points;
        const scale = Math.cos(points[0].lat * Math.PI / 180);
        const distance = (a, b) => Math.hypot((a.lat - b.lat) * 111000, (a.lng - b.lng) * 111000 * scale);
        const result = [];
        const origin = [];
        points.forEach((point, idx) => {
            let length = 0;
            let removeFrom = -1;
            for (let i = result.length - 1; i >= 0; i--) {
                if (i < result.length - 1) length += distance(result[i], result[i + 1]);
                const gap = distance(result[i], point);
                if (length + gap > 240) break;
                if (result.length - i >= 2 && length + gap > 15 && (length + gap <= 160 ? gap < 6 : gap < 1) && length > gap * 4) {
                    removeFrom = i + 1;
                }
            }
            // Il taglio e' un artefatto solo se rimuove un unico tratto
            // consecutivo del percorso originale: se invece tagliasse un mix di
            // punti dell'andata e del ritorno (strada percorsa nei due sensi,
            // es. il cappio della stazione di Maerne) e' una vera deviazione.
            if (removeFrom !== -1 && origin[result.length - 1] - origin[removeFrom] === result.length - 1 - removeFrom) {
                result.splice(removeFrom);
                origin.splice(removeFrom);
            }
            if (!result.length || distance(result[result.length - 1], point) > 2) {
                result.push(point);
                origin.push(idx);
            }
        });
        return result;
    }

    // Metri di arretramento tollerati quando il nuovo rilevamento GPS
    // e' leggermente indietro rispetto all'ultima posizione sul tracciato.
    const BACKTRACK_TOLERANCE = 150;
    // Oltre questa distanza in linea d'aria tra due rilevamenti il marker
    // salta: una scivolata cosi' lunga sembrerebbe un teletrasporto.
    const MAX_DIRECT_MOTION_M = 1500;

    function routePoints(from, to, geometry, strict, minArc = -Infinity) {
        const points = (Array.isArray(geometry) ? geometry : []).map(normalizeLatLng).filter(Boolean);
        if (points.length < 2) return null;
        const scale = Math.cos((from.lat + to.lat) * Math.PI / 360);
        const distance = (a, b) => Math.hypot((a.lat - b.lat) * 111000, (a.lng - b.lng) * 111000 * scale);
        // Lunghezza cumulata lungo la shape: serve per non agganciare un
        // ramo sbagliato quando il percorso ripassa sulla stessa strada.
        const arc = [0];
        for (let i = 1; i < points.length; i++) arc.push(arc[i - 1] + distance(points[i - 1], points[i]));
        const maxOffset = strict ? 35 : 100;
        function project(p, floor, hintArc = null, ceiling = Infinity) {
            const candidates = [];
            let best = null;
            for (let i = 0; i < points.length - 1; i++) {
                const a = points[i], b = points[i + 1];
                const dx = (b.lng - a.lng) * scale, dy = b.lat - a.lat;
                const t = Math.max(0, Math.min(1, ((p.lng - a.lng) * scale * dx + (p.lat - a.lat) * dy) / (dx * dx + dy * dy || 1)));
                const point = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
                const position = arc[i] + distance(a, point);
                if (position < floor || position > ceiling) continue;
                const candidate = { i, t, point, d: distance(p, point), arc: position };
                if (!best || candidate.d < best.d) best = candidate;
                candidates.push(candidate);
            }
            if (!best || hintArc == null) return best;
            // Su strade percorse in entrambi i sensi il ramo sbagliato puo'
            // risultare il piu' vicino: tra i punti entro tolleranza vince
            // quello contiguo all'ultima posizione sul tracciato.
            let closest = null;
            for (const candidate of candidates) {
                if (candidate.d > maxOffset) continue;
                const gap = Math.abs(candidate.arc - hintArc);
                if (!closest || gap < closest.gap) closest = { ...candidate, gap };
            }
            return closest || best;
        }
        const hintArc = Number.isFinite(minArc) ? minArc + BACKTRACK_TOLERANCE : null;
        let a = project(from, minArc, hintArc) || project(from, -Infinity, hintArc);
        const b = project(to, -Infinity, hintArc);
        if (!a || !b) return null;
        if (a.d > maxOffset || b.d > maxOffset) return null;
        if (b.arc < a.arc) {
            // 'a' ha agganciato un ramo del tracciato oltre il nuovo
            // rilevamento (stessa strada percorsa in due sensi): riprova
            // limitando la partenza ai rami che non superano il traguardo.
            const earlier = project(from, minArc, null, b.arc + 1) || project(from, -Infinity, null, b.arc + 1);
            if (!earlier || earlier.d > maxOffset) return null;
            a = earlier;
        }
        const route = [a.point, ...points.slice(a.i + 1, b.i + 1), b.point];
        const length = route.slice(1).reduce((sum, p, i) => sum + distance(route[i], p), 0);
        if (length > Math.max(500, distance(from, to) * 5)) return null;
        // Gli estremi restano sui punti GPS: il marker non salta mai da/a
        // una proiezione fuori strada, ma scivola dolcemente sul tracciato.
        return { route: [from, ...route, to], arcA: a.arc, leadIn: distance(from, a.point), targetArc: b.arc };
    }

    function createVehicleMotionController(options = {}) {
        const now = typeof options.now === 'function' ? options.now : fallbackNow;
        const defaultDuration = Number.isFinite(Number(options.duration)) ? Math.max(0, Number(options.duration)) : 1000;
        const defaultEasing = typeof options.easing === 'function' ? options.easing : progress => progress;
        const requestFrame = typeof options.requestAnimationFrame === 'function'
            ? options.requestAnimationFrame
            : typeof global.requestAnimationFrame === 'function'
                ? global.requestAnimationFrame.bind(global)
                : callback => global.setTimeout(callback, 16);
        const cancelFrame = typeof options.cancelAnimationFrame === 'function'
            ? options.cancelAnimationFrame
            : typeof global.cancelAnimationFrame === 'function'
                ? global.cancelAnimationFrame.bind(global)
                : handle => global.clearTimeout(handle);
        const reducedMotion = typeof options.reducedMotion === 'function'
            ? options.reducedMotion
            : () => Boolean(global.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
        const states = new Map();
        // Posizione (in metri lungo la shape) raggiunta da ciascun marker:
        // mantiene la continuita' tra un campione e il successivo.
        const progressArcs = new Map();
        let frameHandle = null;

        function schedule() {
            if (frameHandle === null) frameHandle = requestFrame(frame);
        }

        function frame() {
            frameHandle = null;
            const timestamp = now();
            states.forEach((state, marker) => {
                if (typeof marker?.setLatLng !== 'function') {
                    states.delete(marker);
                    return;
                }
                const total = state.end - state.start;
                const progress = total <= 0 ? 1 : Math.max(0, Math.min(1, (timestamp - state.start) / total));
                if (progress === 1) {
                    if (state.geometry) {
                        progressArcs.set(marker, {
                            geometry: state.geometry,
                            arc: state.targetArc
                        });
                    }
                    finish(marker, state.to, state.onFrame);
                    return;
                }
                const eased = state.easing(progress);
                const travelled = state.length * eased;
                let remaining = travelled;
                let index = 0;
                while (index < state.distances.length - 1 && remaining > state.distances[index]) remaining -= state.distances[index++];
                const a = state.route[index], b = state.route[index + 1];
                const fraction = state.distances[index] ? remaining / state.distances[index] : 1;
                const point = [a.lat + (b.lat - a.lat) * fraction, a.lng + (b.lng - a.lng) * fraction];
                marker.setLatLng(point);
                if (state.geometry) {
                    const alongTrack = Math.max(0, travelled - state.leadIn);
                    const trackLength = Math.max(0, state.targetArc - state.arcA);
                    progressArcs.set(marker, {
                        geometry: state.geometry,
                        arc: state.arcA + Math.min(alongTrack, trackLength)
                    });
                }
                state.onFrame?.(point, progress, marker);
            });
            if (states.size) schedule();
        }

        function finish(marker, target, onFrame) {
            states.delete(marker);
            if (typeof marker?.setLatLng === 'function') {
                const point = [target.lat, target.lng];
                marker.setLatLng(point);
                onFrame?.(point, 1, marker);
            }
        }

        function move(marker, targetValue, moveOptions = {}) {
            const target = normalizeLatLng(targetValue);
            if (!target || typeof marker?.setLatLng !== 'function') return 0;
            const timestamp = now();
            const duration = Number.isFinite(Number(moveOptions.duration))
                ? Math.max(0, Number(moveOptions.duration))
                : defaultDuration;
            const end = Number.isFinite(Number(moveOptions.deadline))
                ? Number(moveOptions.deadline)
                : timestamp + duration;
            const onFrame = typeof moveOptions.onFrame === 'function' ? moveOptions.onFrame : null;
            const current = normalizeLatLng(marker.getLatLng?.()) || target;
            const samePosition = Math.abs(current.lat - target.lat) < 1e-9 && Math.abs(current.lng - target.lng) < 1e-9;

            if (reducedMotion() || samePosition || end <= timestamp) {
                finish(marker, target, onFrame);
                return 0;
            }

            const hint = progressArcs.get(marker);
            const minArc = hint && hint.geometry && hint.geometry === moveOptions.geometry
                ? hint.arc - BACKTRACK_TOLERANCE
                : -Infinity;
            const track = routePoints(current, target, moveOptions.geometry, moveOptions.requireGeometry, minArc);
            if (!track) {
                progressArcs.delete(marker);
                // Tracciato assente o incompatibile: il marker scivola in
                // linea retta invece di scattare, tranne salti irrealistici.
                const sc = Math.cos((current.lat + target.lat) * Math.PI / 360);
                const gap = Math.hypot((current.lat - target.lat) * 111000, (current.lng - target.lng) * 111000 * sc);
                if (moveOptions.requireGeometry && gap > MAX_DIRECT_MOTION_M) {
                    finish(marker, target, onFrame);
                    return 0;
                }
            }
            const route = track?.route || [current, target];
            const scale = Math.cos(current.lat * Math.PI / 180);
            const distances = route.slice(1).map((point, i) => Math.hypot(
                (point.lat - route[i].lat) * 111000,
                (point.lng - route[i].lng) * 111000 * scale
            ));
            states.set(marker, {
                route, distances, length: distances.reduce((a, b) => a + b, 0),
                geometry: track ? moveOptions.geometry : null,
                arcA: track?.arcA || 0,
                leadIn: track?.leadIn || 0,
                targetArc: track?.targetArc || 0,
                start: timestamp,
                end,
                to: target,
                easing: typeof moveOptions.easing === 'function' ? moveOptions.easing : defaultEasing,
                onFrame
            });
            schedule();
            return end - timestamp;
        }

        function snap(marker, targetValue) {
            const target = normalizeLatLng(targetValue);
            if (target) finish(marker, target, states.get(marker)?.onFrame);
        }

        function cancel(marker) {
            states.delete(marker);
            progressArcs.delete(marker);
        }

        function cancelAll() {
            states.clear();
            progressArcs.clear();
            if (frameHandle !== null) {
                cancelFrame(frameHandle);
                frameHandle = null;
            }
        }

        return {
            move,
            snap,
            cancel,
            cancelAll,
            isAnimating: marker => states.has(marker),
            size: () => states.size
        };
    }

    const api = { createController: createVehicleMotionController, cleanRoute };
    global.ACTVVehicleMotion = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
