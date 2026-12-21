/** Compact line labels for the Home and stop picker. Keep GTFS IDs for colour selection. */
function stopLineTags(stop, limit) {
    const lines = Array.isArray(stop.lines) ? stop.lines : [];
    const tags = lines.slice(0,limit).map(item => {
        const name = String(item?.alias ?? item?.line ?? item);
        const tag = stop.lineTags?.[name];
        const tone = /^N/i.test(name) ? 'night' :
            ['US','UN','EN','ES'].includes(tag) || (!tag && /E$/i.test(name)) ? 'blue' : 'red';
        const text = name.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
        return '<span class="stop-line-tag tag-' + tone + '">' + text + '</span>';
    });
    if (lines.length > limit) tags.push('<span class="tag-more">+' + (lines.length-limit) + '</span>');
    return '<span class="stop-line-tags">' + tags.join('') + '</span>';
}
if (typeof module !== 'undefined') module.exports = stopLineTags;
