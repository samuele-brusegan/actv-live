(function () {
    const path = location.pathname.replace(/\/$/, '') || '/';
    if (path.startsWith('/admin') || path === '/widget' || new URLSearchParams(location.search).get('embedded') === '1') return;
    const finalStyles = document.createElement('link');
    finalStyles.rel = 'stylesheet';
    finalStyles.href = '/css/app-shell.css?v=5';
    document.head.appendChild(finalStyles);

    const tabs = [
        ['/', 'Home', 'M3 10 12 3l9 7v11h-6v-7H9v7H3Z', ['/home-alt']],
        ['/stopList', actvT('js.appShell.stops', 'Fermate'), 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0', ['/fermata','/aut/stops/stop','/line-schedule','/trip-details','/trip-map']],
        ['/route-finder', actvT('profile.routes','Percorsi'), 'M8 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0H18a3.5 3.5 0 0 1 0 7H6a3.5 3.5 0 0 0 0 7h10m0 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0', ['/route-results','/route-details','/station-selector','/trip-finder']],
        ['/live-map', actvT('tripDetails.mapTab','Mappa'), 'M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3ZM9 2v17m6-14v17', ['/lines-map']],
        ['/profile', actvT('profile.title','Profilo'), 'M17 7a5 5 0 1 1-10 0 5 5 0 1 1 10 0M3 21a9 7 0 0 1 18 0Z', ['/feedback','/privacy','/delete-cookie','/delay-stats','/credits','/beta']]
    ];
    const nav = document.createElement('nav');
    nav.className = 'actv-bottom-nav';
    nav.setAttribute('aria-label', actvT('profile.nav','Navigazione principale'));
    for (const [href, label, icon, children] of tabs) {
        const link = document.createElement('a');
        link.href = href;
        if (path === href || children.some(p => path === p || path.startsWith(p + '/'))) {
            link.className = 'active';
            link.setAttribute('aria-current', path === href ? 'page' : 'location');
        }
        link.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icon}"/></svg>`;
        link.append(label);
        nav.append(link);
    }
    document.body.append(nav);
    // Keep contextual back links when a timetable or a stop was opened from another tab.
    if (document.referrer) {
        const previous = new URL(document.referrer);
        const back = document.querySelector('.header-green a.back-button, .schedule-back');
        if (previous.origin === location.origin && back && ['/live-map', '/profile', '/', '/route-finder', '/stopList'].includes(previous.pathname)
            && !back.getAttribute('href').startsWith('javascript:')) {
            back.href = previous.href;
            back.setAttribute('aria-label', actvT('ui.back','Indietro'));
        }
    }
})();
