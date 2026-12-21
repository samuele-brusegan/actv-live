// Pass the Leaflet viewport only when switching views, leaving shared links intact.
window.bindMapViews = (map, service, line) => {
    const target = document.querySelector('.mode-tabs a:not([aria-current])');
    const [lat, lng, zoom] = (new URLSearchParams(location.search).get('center') || '').split(',').map(Number);
    const restore = Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && zoom >= 1 && zoom <= 22;
    if (restore) map.setView([lat, lng], zoom);
    function sync() {
        const params = new URLSearchParams(location.search);
        if (line) {
            params.set('view', 'lines');
            if (!params.has('destination') && !params.has('tripId') && line()) params.set('line', line());
        } else params.delete('view');
        const center = map.getCenter();
        params.set('center', [center.lat.toFixed(6), center.lng.toFixed(6), map.getZoom()].join(','));
        params.set('service', service());
        target.href = '/live-map?' + params;
    }
    map.on('moveend', sync);
    target.addEventListener('click', sync);
    sync();
    return restore;
};
