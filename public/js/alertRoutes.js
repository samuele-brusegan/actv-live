// The choice belongs to the boarding stop. Keep old shared filters until the user edits it.
const renderAlertRoutes = (() => {
    const el = id => document.getElementById(id);
    const t = key => actvT('alerts.' + key);
    const editor = el('route-editor'), add = el('route-add'), save = el('route-save');
    const input = el('route-stop'), matches = el('route-matches'), message = el('route-message');
    const choices = el('route-choices'), list = el('route-options-list'), filter = el('route-filter');
    const key = r => r.line + ' → ' + r.dest;
    const normalize = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();
    const stopSearch = name => normalize(name).replace(/\bp\.le\b/g,'piazzale')
        .replace(/\bf\.te\b/g,'fondamente').replace(/[".]/g,'').replace(/\s+/g,' ');
    let catalog, selected, version = 0, refresh;
    let initialStop = new URLSearchParams(location.search).get('alertStop');
    function node(tag, text) {
        const element = document.createElement(tag);
        element.textContent = text;
        return element;
    }
    function button(text, action) {
        const btn = node('button', text);
        btn.type = 'button';
        btn.onclick = action;
        return btn;
    }
    function reset() {
        version++;
        selected = null;
        matches.replaceChildren();
        choices.hidden = true;
        filter.value = message.textContent = '';
        save.disabled = true;
    }
    function close() {
        reset();
        editor.hidden = true;
        add.hidden = false;
        add.focus();
    }
    function validate() {
        const count = list.querySelectorAll('input:checked').length;
        save.disabled = !count || count > 50;
        save.textContent = t('save') + (count > 1 ? ' (' + count + ')' : '');
        message.textContent = count > 50 ? t('max') : '';
    }
    function option(route, checked) {
        const row = node('label','');
        const box = node('input','');
        box.type = 'checkbox';
        box.checked = checked;
        box.route = route;
        const text = node('span',route ? key(route) : t('all'));
        if (route?.next && route.next !== route.dest) text.append(node('small',t('next') + ' · ' + route.next));
        row.append(box,text);
        list.append(row);
        box.onchange = () => {
            if (box.checked) {
                if (route) list.querySelector('input').checked = false;
                else list.querySelectorAll('input').forEach(other => { other.checked = other === box; });
            }
            validate();
        };
    }
    filter.oninput = () => {
        const query = normalize(filter.value);
        let found = false;
        for (const row of list.children) {
            row.hidden = !normalize(row.textContent).includes(query);
            if (!row.hidden) found = true;
        }
        message.textContent = found ? '' : t('none');
    };
    async function choose(stop) {
        reset();
        const token = version;
        const watched = getMonitoredStops();
        const existing = watched.find(s => String(s.id) === String(stop.id));
        if (!existing && watched.length >= 30) { message.textContent = t('limit'); return; }
        selected = {...stop,...existing};
        input.scrollIntoView({block:'nearest'});
        input.value = selected.name;
        message.textContent = t('loading');
        try {
            const response = await fetch('/api/alert-routes?stop=' + encodeURIComponent(selected.id));
            if (!response.ok) throw new Error();
            const routes = await response.json();
            if (token !== version) return;
            const saved = selected.routes || [];
            const options = new Map(routes.map(r => [key(r), r]));
            for (const r of saved) if (!options.has(key(r))) options.set(key(r), r);
            list.replaceChildren();
            const prefs = alertPreferences();
            const legacy = existing && !existing.routes && (prefs.lines || prefs.direction);
            option(null, !!existing && !legacy && !saved.length);
            for (const route of options.values()) {
                option(route, legacy ? matchesAlert({line:route.line,destination:route.dest},prefs)
                    : saved.some(r => key(r) === key(route)));
            }
            choices.hidden = false;
            if (selected.service === 'navigation') {
                // Add short turns that may not be present in the installed GTFS release.
                fetch('/api/navigation/alerts', {cache:'no-store'}).then(r => r.ok ? r.json() : null).then(data => {
                    if (token !== version || !data?.available) return;
                    for (const id of String(selected.id).split('-')) {
                        for (const p of data.passages[id] || []) {
                            const route = {line:p.line, dest:p.destination};
                            if (options.has(key(route))) continue;
                            options.set(key(route),route);
                            option(route,false);
                            message.textContent = '';
                        }
                    }
                    filter.hidden = options.size < 5;
                    if (filter.value) filter.oninput();
                }).catch(() => { /* Keep scheduled options. */ });
            }
            filter.hidden = options.size < 5;
            validate();
            if (!options.size) message.textContent = t('noRoutes');
            editor.scrollIntoView({block:'nearest'});
        } catch {
            if (token === version) message.textContent = t('error');
        }
    }
    async function search() {
        reset();
        const token = version;
        if (!catalog) {
            message.textContent = t('loading');
            try {
                const response = await fetch('/api/stops');
                if (!response.ok) throw new Error();
                const data = await response.json();
                if (token !== version) return;
                const stops = new Map();
                for (const s of data) {
                    if (!s.stop_name || !s.stop_id) continue;
                    const name = s.stop_name.trim(), service = s.service || 'automobilistico', k = service + ':' + normalize(name);
                    if (!stops.has(k)) stops.set(k,{name,service,ids:[]});
                    stops.get(k).ids.push(String(s.stop_id));
                }
                catalog = [...stops.values()].map(s => ({name:s.name,id:s.ids.join('-'),service:s.service}));
            } catch {
                if (token === version) message.textContent = t('error');
                return;
            }
        }
        const query = stopSearch(input.value);
        let favorites = [];
        try { favorites = JSON.parse(localStorage.getItem('favorite_stops')) || []; } catch {}
        const names = new Set(favorites.filter(s => s?.name).map(s => normalize(s.name)));
        const results = catalog.filter(s => query ? stopSearch(s.name).includes(query) || s.id.split('-').includes(query)
            : names.has(normalize(s.name)));
        results.sort((a,b) => Number(stopSearch(b.name).startsWith(query)) - Number(stopSearch(a.name).startsWith(query)) ||
            a.name.localeCompare(b.name,'it'));
        message.textContent = query ? (results.length ? '' : t('none')) : t('bus');
        if (!query && results.length) matches.append(node('small',t('fav')));
        for (const stop of results.slice(0,20)) {
            const btn = button(stop.name, () => choose(stop));
            btn.append(node('small',(stop.service === 'navigation' ? t('water') : 'Bus') + ' · ' + stop.id.split('-').join(' · ')));
            matches.append(btn);
        }
    }
    function open(stop) {
        editor.hidden = false;
        add.hidden = true;
        input.value = '';
        if (stop) { input.focus({preventScroll:true}); choose(stop); }
        else { input.focus(); search(); }
    }
    input.oninput = search;
    add.onclick = () => open();
    el('route-cancel').onclick = close;
    save.onclick = () => {
        if (!selected || save.disabled) return;
        const routes = [...list.querySelectorAll('input:checked')].filter(box => box.route)
            .map(({route}) => ({line:route.line,dest:route.dest}));
        saveStopRoutes(selected,routes);
        close();
        refresh();
    };
    return (container, render) => {
        refresh = render;
        const prefs = alertPreferences();
        for (const stop of getMonitoredStops()) {
            const row = node('div','');
            row.className = 'alert-route';
            const title = node('a',stop.name);
            title.href = '/aut/stops/stop?' + new URLSearchParams({id:stop.id,name:stop.name});
            const legacy = [prefs.lines,prefs.direction].filter(Boolean).join(' → ');
            const summary = stop.routes ? stop.routes.map(key).join('\n') : legacy;
            const edit = button(t('edit'),() => open(stop));
            const remove = button(t('remove'),() => {
                if (selected?.id === stop.id) close();
                removeMonitoredStop(stop.id);
                refresh();
            });
            for (const btn of [edit,remove]) btn.setAttribute('aria-label',btn.textContent + ' ' + stop.name);
            const prefix = stop.service === 'navigation' ? t('water') + ' · ' : '';
            row.append(title,node('p',prefix + (summary || t('all'))),edit,remove);
            container.append(row);
            if (String(stop.id) === initialStop) {
                initialStop = null;
                open(stop);
            }
        }
    };
})();
