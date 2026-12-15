const tags = require('../../public/js/lineTags');

test('distinguishes urban, extraurban and night lines while keeping the original order', () => {
    document.body.innerHTML = tags({lines:['6','5E','N1','8/'], lineTags:{6:'UM','5E':'EN',N1:'UM'}},3);
    expect(document.querySelector('.tag-red').textContent).toBe('6');
    expect(document.querySelector('.tag-blue').textContent).toBe('5E');
    expect(document.querySelector('.tag-night').textContent).toBe('N1');
    expect(document.querySelector('.tag-more').textContent).toBe('+1');
});

test('labels from saved stops are rendered as text', () => {
    document.body.innerHTML = tags({lines:[{alias:'<b>7E</b>'}]},4);
    expect(document.querySelector('b')).toBeNull();
    expect(document.querySelector('.stop-line-tag').textContent).toBe('<b>7E</b>');
});
