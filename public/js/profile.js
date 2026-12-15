(() => {
    const byId = id => document.getElementById(id);
    const lang = document.documentElement.lang;
    const master = byId('alerts');
    function refreshStatus() {
        master.checked = areNotificationsEnabled();
        if (!master.checked) byId('push-status').textContent = actvT('profile.disabled');
        else if (window.Notification?.permission !== 'granted') byId('push-status').textContent = actvT('profile.blocked');
        else if (!getMonitoredStops().length) byId('push-status').textContent = actvT('profile.empty');
    }
    function item(list, name, url, remove) {
        const row = document.createElement('div');
        row.className = 'profile-item';
        const link = document.createElement('a');
        link.href = url;
        link.textContent = name;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = actvT('profile.remove');
        button.setAttribute('aria-label', button.textContent + ' ' + name);
        button.onclick = () => { remove(); renderLists(); };
        row.append(link, button);
        list.append(row);
        return link;
    }
    function renderLists() {
        const ride = currentRideAlert();
        const rideList = byId('ride-list');
        rideList.replaceChildren();
        if (ride) {
            item(rideList, actvT('profile.current') + ' · ' + ride.name,
                '/trip-details?' + new URLSearchParams({tripId:ride.trip,stopId:ride.stop}), () => {
                    localStorage.removeItem('ride_alert');
                    syncPush();
                });
        }
        const watched = byId('monitor-list');
        const saved = byId('saved-list');
        watched.replaceChildren();
        saved.replaceChildren();
        const stopUrl = (id, name) => '/aut/stops/stop?' + new URLSearchParams({ id, name });
        renderAlertRoutes(watched, renderLists);
        let favorites;
        try { favorites = JSON.parse(localStorage.getItem('favorite_stops')); } catch { favorites = []; }
        if (Array.isArray(favorites)) favorites.forEach((stop, i) => {
            item(saved, stop.name, stopUrl(stop.ids?.join('-') || stop.id, stop.name), () => {
                favorites.splice(i, 1);
                localStorage.setItem('favorite_stops', JSON.stringify(favorites));
            });
        });
        for (const route of getFavoriteRoutes()) {
            const link = item(saved, route.origin.name + ' → ' + route.destination.name, '/route-finder', () => removeFavoriteRoute(route.key));
            link.onclick = () => {
                localStorage.setItem('route_origin', JSON.stringify(route.origin));
                localStorage.setItem('route_destination', JSON.stringify(route.destination));
            };
        }
        if (!saved.children.length) {
            const text = document.createElement('p');
            text.textContent = actvT('profile.favoritesEmpty');
            saved.append(text);
        }
        refreshStatus();
    }
    master.onchange = async () => {
        master.disabled = true;
        try {
            if (master.checked) {
                if (await enableNotifications()) await syncPush();
            } else await toggleNotifications();
        } finally {
            master.disabled = false;
            refreshStatus();
        }
    };
    byId('threshold').value = getDelayThreshold();
    byId('threshold').onchange = e => setDelayThreshold(Number(e.target.value));
    const prefs = alertPreferences();
    const dayLabel = new Intl.DateTimeFormat(lang, { weekday:'short' });
    for (let i = 1; i <= 7; i++) {
        const label = document.createElement('label');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.setAttribute('aria-label', new Intl.DateTimeFormat(lang, { weekday:'long' }).format(new Date(2024, 0, i)));
        box.value = i;
        box.checked = prefs.days.includes(i);
        const text = document.createElement('span');
        text.textContent = dayLabel.format(new Date(2024, 0, i)).slice(0, 2);
        label.append(box, text);
        byId('days').append(label);
    }
    const fields = ['arrival', 'from', 'to'];
    fields.forEach(id => byId(id).value = prefs[id]);
    byId('passed').checked = prefs.passed;
    function scheduleSummary() {
        const days = prefs.days.length === 7 ? actvT('alerts.daily') :
            prefs.days.map(i => dayLabel.format(new Date(2024,0,i))).join(', ');
        byId('alert-schedule').textContent = days + ' · ' +
            (prefs.from === prefs.to ? actvT('alerts.day') : prefs.from + ' – ' + prefs.to);
    }
    scheduleSummary();
    function saveAlerts(event) {
        const days = [...byId('days').querySelectorAll('input:checked')].map(input => Number(input.value));
        if (!days.length) { event.target.checked = true; return; }
        fields.forEach(id => {
            if (byId(id).validity.valid) prefs[id] = byId(id).value.trim();
            else byId(id).value = prefs[id];
        });
        prefs.arrival = Number(prefs.arrival);
        prefs.days = days;
        scheduleSummary();
        prefs.passed = byId('passed').checked;
        localStorage.setItem('alert_preferences', JSON.stringify(prefs));
        syncPush();
    }
    [...fields, 'passed', 'days'].forEach(id => byId(id).onchange = saveAlerts);
    for (const [id, key, initial] of [
        ['optimize', 'route_optimize', 'time'], ['service', 'actv-live-map-service', 'both'],
        ['radius', 'tripMap_alertDistanceM', '0'], ['alight', 'alight_stops', '1'], ['theme-choice', 'theme', 'system']
    ]) {
        const field = byId(id);
        field.value = localStorage.getItem(key) || initial;
        field.onchange = async () => {
            if (id === 'radius' && field.value !== '0' && await requestNotificationPermission() !== 'granted') {
                field.value = '0';
                window.actvAlert?.(actvT('js.notif.blocked'));
            }
            if (field.value === 'system') localStorage.removeItem(key);
            else localStorage.setItem(key, field.value);
            if (id === 'alight' && currentRideAlert()) {
                const ride = currentRideAlert();
                ride.lead = Number(field.value);
                localStorage.setItem('ride_alert', JSON.stringify(ride));
                syncPush();
            }
            if (id === 'theme-choice') updateTheme();
        };
    }
    byId('language').value = lang;
    byId('language').onchange = e => location.assign('/profile?lang=' + e.target.value);
    renderLists();
    window.addEventListener('pageshow', renderLists);
    window.addEventListener('storage', renderLists);
})();
