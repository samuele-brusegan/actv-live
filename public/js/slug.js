/**
 * Slugify lato client: deve rispecchiare actv_slugify() in public/functions.php.
 * Serve per costruire URL SEO-friendly /fermata/{slug} dai nomi delle fermate.
 */
(function () {
    const MAP = {
        'à':'a','á':'a','â':'a','ä':'a','è':'e','é':'e','ê':'e','ë':'e',
        'ì':'i','í':'i','î':'i','ï':'i','ò':'o','ó':'o','ô':'o','ö':'o',
        'ù':'u','ú':'u','û':'u','ü':'u','ç':'c','ñ':'n','ß':'ss',
        "'":'','’':'','`':''
    };
    window.actvSlug = function (name) {
        return String(name || '').trim().toLowerCase()
            .split('').map(c => MAP[c] !== undefined ? MAP[c] : c).join('')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
    };
    window.actvStopUrl = function (name) {
        const slug = window.actvSlug(name);
        return slug ? '/fermata/' + slug : '/stopList';
    };
})();
