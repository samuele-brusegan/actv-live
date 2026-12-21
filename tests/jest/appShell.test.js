beforeEach(() => {
    jest.resetModules();
    document.head.replaceChildren();
    document.body.replaceChildren();
});

test.each([
    ['/', '/'], ['/fermata/mestre', '/stopList'], ['/trip-details?tripId=3', '/stopList'],
    ['/route-results', '/route-finder'], ['/lines-map', '/live-map'], ['/privacy', '/profile']
])('la pagina %s mantiene attiva solo la tab %s', (path, target) => {
    history.replaceState(null, '', path);
    require('../../public/js/app-shell');
    const tabs = document.querySelectorAll('.actv-bottom-nav a');
    expect(tabs).toHaveLength(5);
    expect([...tabs].filter(a => a.hasAttribute('aria-current')).map(a => a.pathname)).toEqual([target]);
});

test.each(['/station-selector?embedded=1', '/widget', '/admin/logs'])('nessuna barra in %s', path => {
    history.replaceState(null, '', path);
    require('../../public/js/app-shell');
    expect(document.querySelector('nav')).toBeNull();
});
