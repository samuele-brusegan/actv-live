require('../../public/js/mapViews');

test('Mezzi e Linee mantengono filtro, centro e zoom anche al ritorno', () => {
    document.body.innerHTML = '<nav class="mode-tabs"><a></a></nav>';
    window.history.replaceState({}, '', '/live-map?center=45.4,12.3,14');
    const map = {setView:jest.fn(),on:jest.fn(),getCenter:()=>({lat:45.47,lng:12.25}),getZoom:()=>15};
    expect(window.bindMapViews(map,()=> 'navigation',()=> '2')).toBe(true);
    expect(map.setView).toHaveBeenCalledWith([45.4,12.3],14);
    const link = document.querySelector('a');
    const params = new URL(link.href).searchParams;
    expect(Object.fromEntries(params)).toEqual({view:'lines',service:'navigation',line:'2',center:'45.470000,12.250000,15'});
    window.history.replaceState({}, '',link.href);
    window.bindMapViews(map,()=> 'navigation');
    const back = new URL(link.href).searchParams;
    expect(back.has('view')).toBe(false);
    expect(back.get('line')).toBe('2');
    expect(map.setView).toHaveBeenLastCalledWith([45.47,12.25],15);
});
