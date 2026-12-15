const Journey = (() => {
    const key = 'active_journey';
    const tr = name => actvT('flow.' + name);
    const read = () => {
        try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
    };
    const start = value => localStorage.setItem(key, JSON.stringify(value));

    // GTFS times can exceed 24:00. Use Rome wall time relative to the service day.
    function minute(time, floor = 0) {
        const [h,m] = String(time).split(':').map(Number);
        let value = h * 60 + m;
        while (value < floor) value += 1440;
        return value;
    }
    function nowAt(date, now = new Date()) {
        const local = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Rome',dateStyle:'short',timeStyle:'short'}).format(now);
        const [day,clock] = local.split(' ');
        return (Date.parse(day) - Date.parse(date)) / 60000 + minute(clock);
    }
    function timeline(legs, now, updates = {}, requested = 0) {
        let clock = requested, ready = 0;
        const steps = legs.map(leg => {
            const scheduled = minute(leg.departure_time,clock);
            clock = minute(leg.arrival_time,scheduled);
            const update = updates[leg.trip_id];
            const delay = id => Math.round((update?.predictions?.find(p => String(p.id) === String(id))?.delay ?? update?.delay_seconds ?? 0) / 60);
            const walking = leg.type === 'walking';
            const begin = walking ? Math.max(ready,scheduled) : scheduled + delay(leg.origin_id);
            const end = walking ? begin + clock - scheduled : clock + delay(leg.destination_id);
            const cancelled = update?.status === 'cancelled';
            const step = {leg,begin,end,scheduled,walking,cancelled,live:!!update,ready,update};
            ready = end;
            return step;
        });
        const index = steps.findIndex(step => now < step.end);
        if (index < 0) return null;
        const current = steps[index];
        const waitingForTransfer = index > 0 && !current.walking && now < current.begin &&
            steps.slice(0,index).some(step => !step.walking);
        const change = waitingForTransfer ? current : steps.slice(index + 1).find(step => !step.walking);
        const margin = change ? change.begin - (waitingForTransfer ? now : change.ready) : null;
        const risk = current.cancelled || !!change && (change.cancelled || margin <= 2);
        return {current,change,margin,risk};
    }
    function nextStop(step, stops, now) {
        const {leg,begin,end,scheduled} = step;
        if (!step.walking && (step.cancelled || now < begin)) {
            return {id:leg.origin_id,name:leg.origin,at:now,service:leg.service};
        }
        let clock = scheduled;
        const from = stops.findIndex(s => String(s.stop_id) === String(leg.origin_id));
        const to = stops.findIndex((s,i) => i > from && String(s.stop_id) === String(leg.destination_id));
        if (from >= 0 && to > from) {
            for (const stop of stops.slice(from + 1,to)) {
                clock = minute(stop.arrival_time || stop.departure_time,clock);
                const prediction = step.update?.predictions?.find(p => String(p.id) === String(stop.stop_id));
                const at = clock + (prediction?.delay != null ? Math.round(prediction.delay / 60) : begin - scheduled);
                if (at > now && at <= end) return {id:stop.stop_id,name:stop.stop_name,at,service:leg.service};
            }
        }
        return {id:leg.destination_id,name:leg.destination,at:end,service:step.walking ? null : leg.service};
    }
    function replan(active, stop) {
        const at = Math.max(stop.at,nowAt(active.date));
        const date = new Date(Date.parse(active.date) + at * 60000).toISOString();
        const origin = {type:'stop',id:stop.id,ids:[stop.id],name:stop.name,service:stop.service};
        localStorage.setItem('route_origin',JSON.stringify(origin));
        localStorage.setItem('route_destination',JSON.stringify(active.destination));
        localStorage.setItem('route_departure_date',date.slice(0,10));
        localStorage.setItem('route_departure_time',date.slice(11,16));
        localStorage.setItem('route_return_trip','0');
        location.assign('/route-results');
    }

    function mount() {
        const panel = document.getElementById('active-journey');
        if (!panel) return;
        const cache = new Map();
        let generation = 0;
        let last = null;
        function paint(active, updates, token) {
            const now = nowAt(active.date);
            const state = timeline(active.route.legs, now, updates, active.route.day_offset && active.time ? minute(active.time) : 0);
            const title = panel.querySelector('h2');
            const next = document.getElementById('journey-next');
            const transfer = document.getElementById('journey-margin');
            const button = document.getElementById('journey-replan');
            panel.hidden = false;
            button.hidden = true;
            transfer.textContent = '';
            next.textContent = '';
            if (!state) {
                title.textContent = tr('arrival') + ' ' + active.destination.name + ' · ' + active.route.legs.at(-1).arrival_time.slice(0,5);
                return;
            }
            const {current,change,margin,risk} = state;
            const {leg,begin,end,walking,cancelled} = current;
            const boarding = now < begin && !walking;
            title.textContent = cancelled ? tr('cancel') : walking ? tr('walk') + ' ' + leg.destination :
                boarding ? tr('board') + ' ' + leg.route_short_name + ' · ' + leg.origin :
                leg.route_short_name + ' · ' + tr('alight') + ' ' + leg.destination;
            next.textContent = (cancelled ? '' : tr('in') + ' ' + ((boarding ? begin : end) - now) + ' min · ') +
                tr(current.live ? 'live' : 'schedule');
            transfer.classList.toggle('risk',risk);
            if (change && change !== current) {
                transfer.textContent = (risk ? tr('risk') + ' · ' : '') + change.leg.route_short_name + ' · ' +
                    (change.cancelled ? tr('cancel') : tr('transfer') + ' ' + Math.max(0,change.begin-now) + ' min · ' + tr('margin') + ' ' + margin + ' min');
            }
            if (risk && change === current) transfer.textContent = tr('risk');
            if (!risk) return;
            const show = stops => {
                if (token !== generation) return;
                const stop = nextStop(current,stops,now);
                if (!stop.id || !stop.name) return;
                button.textContent = tr('replan') + ' ' + stop.name;
                button.onclick = () => replan(active,stop);
                button.hidden = false;
            };
            if (walking || boarding || cancelled) return show([]);
            if (!cache.has(leg.trip_id)) {
                cache.set(leg.trip_id,fetch('/api/gtfs-builder?trip_id=' + encodeURIComponent(leg.trip_id))
                    .then(r => r.json()).then(data => Array.isArray(data) ? data : []).catch(() => []));
            }
            cache.get(leg.trip_id).then(show);
        }
        async function refresh() {
            const active = read();
            const token = ++generation;
            if (!active?.route?.legs?.length) { panel.hidden = true; return; }
            const ids = active.route.legs.map(l => l.trip_id).filter(Boolean);
            const signature = JSON.stringify([active.date,ids]);
            if (last?.signature !== signature || Date.now() - last.fetched > 60000) last = null;
            paint(active,last?.updates || {},token);
            const now = nowAt(active.date);
            const first = active.route.legs[0];
            const earliest = minute(first.departure_time,active.route.day_offset && active.time ? minute(active.time) : 0);
            if (!ids.length || now < earliest - 60 || now > earliest + 1440 || document.hidden) return;
            try {
                const response = await fetch('/api/journey-updates?tripIds=' + encodeURIComponent(ids.join(',')),{cache:'no-store'});
                const updates = await response.json();
                if (response.ok && token === generation) {
                    last = {signature,updates,fetched:Date.now()};
                    paint(active,updates,++generation);
                }
            } catch { /* The scheduled timeline remains available offline. */ }
        }
        document.getElementById('journey-end').onclick = () => {
            localStorage.removeItem(key);
            refresh();
        };
        window.addEventListener('pageshow',refresh);
        window.addEventListener('storage',e => { if (e.key === key) refresh(); });
        document.addEventListener('visibilitychange',() => { if (!document.hidden) refresh(); });
        setInterval(() => { if (!document.hidden) refresh(); },30000);
    }
    if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded',mount);
    return {read,start,minute,nowAt,timeline,nextStop};
})();
if (typeof module !== 'undefined') module.exports = Journey;
