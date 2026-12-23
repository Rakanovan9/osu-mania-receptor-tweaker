const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeSkin } = require('./load');

const tick = () => new Promise(done => setImmediate(done));
const skin = (name, time) => ({ name, time });
const list = run => run("$('startList').innerHTML");

test('the skin in use comes first, then the newest; search ignores case', () => {
    const run = loadPage();
    const skins = [skin('old', 1), skin('New', 3), skin('Used', 2)];
    assert.equal(run('sortSkins')(skins, 'used').map(s => s.name).join(), 'Used,New,old');
    assert.equal(run('sortSkins')(skins, null).map(s => s.name).join(), 'New,Used,old');
    assert.equal(run('filterSkins')(skins, ' NE ').map(s => s.name).join(), 'New');
});

test('skin names and the search text are never read as HTML', () => {
    const run = loadPage();
    run('setLib')({ state: 'list', folder: 'f', skins: [skin(`"<img src=x>" & 'y'`, 1)] });
    assert.doesNotMatch(list(run), /<img/);
    assert.match(list(run), /&quot;&lt;img src=x&gt;&quot; &amp; &#39;y&#39;/);
    run("$('startSearch').value = '<b>'; renderSkins()");
    assert.equal(run("$('startNoneText').textContent"), 'No skin matches “<b>”.');
});

test('the app says "not found" only once the list is read', async () => {
    const run = loadPage();
    await tick();
    assert.equal(run('LIB.state'), 'none'); // a browser with no folder chosen
    run("window.chrome = { webview: {} }; LIB.state = 'looking'; refreshSkins()");
    await tick();
    assert.equal(run('LIB.state'), 'looking'); // the app's api is not there yet
    run('(api) => { window.pywebview = { api }; }')({ skins_info: async () => ({ folder: null, found: false, current: null, skins: [] }) });
    await run('refreshSkins')();
    assert.equal(run('LIB.state'), 'none');
    assert.match(run("$('libNoneText').textContent"), /^The app looked/);
});

test('a listed skin opens, and a second one cannot start meanwhile or during a save', async () => {
    const run = loadPage();
    const opened = [];
    const files = fakeSkin({ 'skin.ini': '[Mania]\nKeys: 4' });
    let release;
    run('(api) => { window.pywebview = { api }; }')({
        skins_info: async () => ({ folder: 'f', found: true, current: 'b', skins: [skin('a', 2), skin('b', 1)] }),
        async open_skin(name) { opened.push(name); await new Promise(done => { release = done; }); return { id: 1, name }; },
        read_file: async (id, rel) => { const b = await files.read(rel); return b && Buffer.from(b).toString('base64'); }
    });
    await run('refreshSkins')();
    assert.match(list(run), /In use in osu![\s\S]*>a</);
    const first = run('openListed(LIB.skins[0])');
    await run('openListed(LIB.skins[1])');
    release();
    await first;
    assert.equal(run('S.skin.name'), 'b');
    run('S.skin.busy = true');
    await run('openListed(LIB.skins[1])');
    assert.deepEqual(opened, ['b']);
});

test('the browser asks before reading the remembered folder again', async () => {
    const run = loadPage();
    await tick();
    const file = { getFile: async () => ({ lastModified: 5 }) };
    const dir = (name, ini) => ({ kind: 'directory', name, getFileHandle: async f => { if (f !== ini) throw new Error('none'); return file; } });
    let permission = 'prompt';
    run('h => { LIB.root = h; }')({
        name: 'Skins',
        queryPermission: async () => permission,
        requestPermission: async () => (permission = 'granted'),
        async *values() { yield dir('one', 'skin.ini'); yield dir('two', 'Skin.ini'); yield dir('not a skin'); yield { kind: 'file' }; }
    });
    await run('refreshSkins')();
    assert.equal(run('LIB.state'), 'ask');
    await run('grantSkins')();
    assert.equal(run('LIB.state'), 'list');
    assert.equal(run('LIB.skins.map(s => s.name).join()'), 'one,two');
});
