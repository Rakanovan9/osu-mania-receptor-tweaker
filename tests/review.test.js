// Saving safely: confirmations, the desktop bridge, and things that change while a save or a load runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeImage, fakeSkin, openFakeSkin } = require('./load.js');

const png = () => fakeImage(112, 189, 2, 2, 110, 110);
const mania = (keys, name, down = `${name}d`) => `[Mania]\nKeys: ${keys}\nColumnWidth: 70\nHitPosition: 432\n` +
    [...Array(keys)].map((_, i) => `KeyImage${i}: ${name}\nKeyImage${i}D: ${down}\n`).join('');
const tick = () => new Promise(setImmediate);

async function setup(ini = mania(4, 'k')) {
    const img = await png();
    const fs = fakeSkin({ 'skin.ini': ini, 'k.png': img, 'kd.png': img });
    const run = loadPage();
    run('Date.now = () => globalThis.now || 0');
    run('setMode')('convert');
    await openFakeSkin(run, fs, 4);
    run('Object.assign(S.data.convert, { ncw: 80, nhp: 400, ncwTyped: true }); update()');
    return { fs, run, before: new Map(fs.store) };
}
const html = (run, id) => run(`$('${id}').innerHTML`);
const untouched = (fs, before) => assert.deepEqual([...fs.store.keys()], [...before.keys()]);

test('the confirm button ignores a double-click and a held Enter', async () => {
    const { fs, run, before } = await setup();
    await run('askSkin')('convert');
    assert.match(html(run, 'barActions'), /onclick="confirmSkin\(\)"/);
    run('now = 599');
    await run('confirmSkin()');
    untouched(fs, before);

    const press = (repeat, key = 'Enter') => {
        let stopped = false;
        run('document.on.keydown')({ key, repeat, target: { closest: () => ({}) }, preventDefault: () => { stopped = true; } });
        return stopped;
    };
    assert.deepEqual([press(false), press(true), press(true, 'Tab')], [false, true, false]);

    run('now = 600');
    await run('confirmSkin()');
    assert.equal(run('S.skin.msg.level'), 'ok');
});

test('after a save there is a Done button next to Undo', async () => {
    const { run } = await setup();
    await run('convertSkin')();
    assert.match(html(run, 'barActions'), /clearResult\(\).*undoSave\(\)/);
});

test('a change to what was confirmed closes the confirmation', async () => {
    const { run } = await setup();
    const changes = ['cur().cw = 60', 'cur().source = "image"', 'useGuess(-1); cur().guessPick = { cw: 50, hp: 400, M: M1X }',
        'pickSkinFile(1)', 'S.cover.on = true', 'S.skinIni = false', 'cur().offset = 3', 'setMode("make"); setMode("convert")'];
    for (const change of changes) {
        await run('askSkin')('convert');
        run('setView("file"); update()'); // looking around keeps it
        assert.equal(run('S.skin.pending'), 'convert', change);
        run(`${change}; update()`);
        assert.equal(run('S.skin.pending'), null, change);
        assert.equal(html(run, 'confirm'), '', change);
    }
});

test('nothing can be edited while a save runs', async () => {
    const { fs, run } = await setup();
    const write = fs.write;
    let release;
    const held = new Promise(done => { release = done; });
    fs.write = async (rel, bytes) => { await held; return write(rel, bytes); };
    const save = run('convertSkin')();
    await tick();
    for (const id of ['panel', 'tabs', 'stage']) assert.equal(run(`$('${id}').inert`), true, id);
    const image = run('S.data.convert.src');
    await run('loadFile')(Object.assign(new Blob([await png()], { type: 'image/png' }), { name: 'dropped.png' }));
    assert.equal(run('S.data.convert.src'), image);
    run('pickKeys(7)');
    assert.equal(run('S.skin.keys'), 4);
    release();
    await save;
    for (const id of ['panel', 'tabs', 'stage']) assert.equal(run(`$('${id}').inert`), false, id);
});

test('a save that fails behind the start screen still says so', async () => {
    const { fs, run } = await setup();
    fs.write = async () => { run('goStart()'); throw new Error('disk full'); };
    await run('convertSkin')();
    run('S.home = false; update()');
    assert.match(html(run, 'barNote'), /disk full/);
});

// Behaves like Api in desktop/app.py: every valid pick gets an id, and reads and writes name it
function bridge(folders) {
    const opened = [];
    const api = {
        next: null,
        async pick_skin() {
            const fs = folders[api.next];
            if (!fs) return null;
            if (!await fs.read('skin.ini')) return false;
            return { id: opened.push(fs), name: api.next };
        },
        async read_file(id, rel) {
            const bytes = await opened[id - 1].read(rel);
            return bytes && Buffer.from(bytes).toString('base64');
        },
        async write_file(id, rel, b64) { await opened[id - 1].write(rel, Buffer.from(b64, 'base64')); return true; },
        save_file() {}
    };
    return api;
}

test('the open skin only changes for a valid pick, never during a save', async () => {
    const img = await png();
    const skin = () => fakeSkin({ 'skin.ini': mania(4, 'k'), 'k.png': img, 'kd.png': img });
    const folders = { a: skin(), b: skin(), empty: fakeSkin({}) };
    const api = bridge(folders);
    const run = loadPage();
    run('(api) => { window.pywebview = { api }; }')(api);
    const open = async name => { api.next = name; await run('openSkin')(); };

    await open('a');
    assert.equal(run('S.skin.name'), 'a');
    assert.equal(run("$('skinName').textContent"), 'a');
    await open('empty');
    assert.equal(run('S.skin.name'), 'a');

    run('Object.assign(S.data.convert, { ncw: 80, nhp: 400, ncwTyped: true }); update()');
    const old = new Map(folders.b.store);
    const save = run('convertSkin')();
    await open('b');
    await save;
    assert.equal(run('S.skin.name'), 'a');
    assert.equal(run('S.skin.msg.level'), 'ok', run('S.skin.msg.text'));
    assert.match(folders.a.text('skin.ini'), /HitPosition: 400/);
    assert.deepEqual(folders.b.store, old);

    // Each opened skin keeps writing to its own folder
    const a = run('S.skin.fs');
    await open('b');
    await a.write('own.txt', new Uint8Array([1]));
    assert.deepEqual([folders.a.store.has('own.txt'), folders.b.store.has('own.txt')], [true, false]);
});

test('it says when a skin is being read', async () => {
    const run = loadPage();
    let release;
    const api = bridge({ a: fakeSkin({ 'skin.ini': mania(4, 'k') }) });
    const read = api.read_file;
    api.read_file = async (...args) => { await new Promise(done => { release = done; }); api.read_file = read; return read(...args); };
    run('(api) => { window.pywebview = { api }; }')(api);
    api.next = 'a';
    const opening = run('openSkin')();
    await tick();
    assert.equal(run("$('skinName').textContent"), 'Reading the skin…');
    release();
    await opening;
    assert.equal(run("$('skinName').textContent"), 'a');
});

test('a slower load of the previous key mode is dropped', async () => {
    const { fs, run } = await setup(mania(4, 'k') + mania(7, 'x'));
    const read = fs.read;
    let release;
    const held = new Promise(done => { release = done; });
    fs.read = async rel => { if (rel.startsWith('k')) await held; return read(rel); };
    run('S.skin.cache = new Map()');
    const slow = run('loadSkinKeys')(4);
    await run('loadSkinKeys')(7);
    release();
    await slow;
    assert.deepEqual(run('[S.skin.keys, S.skin.rec.cols.length]').join(), '7,7');

    run('S.skin.cache = new Map()');
    const closing = run('loadSkinKeys')(4);
    run('closeSkin()');
    await closing;
});

test('the noteskin is rebuilt once the new key mode is read', async () => {
    const { run } = await setup(mania(4, 'k') + mania(7, 'k'));
    const built = [];
    run('f => { globalThis.etternaSkin = f; }')((sk, keys) => { built.push([keys, sk.rec.cols.length]); return new Promise(() => {}); });
    run("setMode('etterna')");
    const load = run('loadSkinKeys')(7);
    run('update()'); // drawn while 7K is still being read
    await load;
    assert.deepEqual(built.at(-1), [7, 7]);
});

test('a loose image\'s old values are not claimed for the whole skin', async () => {
    const { run } = await setup();
    assert.match(html(run, 'barText'), /in 4K from 70 \/ 432 to/);
    await run('loadFile')(Object.assign(new Blob([await png()], { type: 'image/png' }), { name: 'loose.png' }));
    assert.match(html(run, 'barText'), /Tweak 2 files in 4K to 80 \/ 400/);
});

test('ticking a key mode under Apply to shows it, and what was entered stays', async () => {
    const { run } = await setup(mania(4, 'k') + mania(7, 'k').replace('ColumnWidth: 70', 'ColumnWidth: 30'));
    const now = () => run('JSON.stringify([S.skin.keys, [...S.skin.targets], S.data.convert.ncw])');
    run('Object.assign(S.data.convert, { hp: 440, source: "ini", ncwTyped: false }); Object.assign(S.data.make, { cw: 75, hp: 455, setDirs: ["up", "up", "up", "up"] }); update()');
    const width = run('S.data.convert.ncw');

    await run('toggleTarget(7, true)');
    assert.equal(now(), JSON.stringify([7, [4, 7], width]), '7K on screen, and 4K keeps its width');
    assert.equal(run('compute(S.data.convert, "convert").gameNow.length'), 7);
    assert.deepEqual(JSON.parse(run('JSON.stringify([S.data.make.cw, S.data.make.hp, S.data.make.setDirs.length])')), [75, 455, 7]);
    await run('askSkin')('convert');
    assert.match(html(run, 'confirm'), /4K: \d+ files? from 70 \/ 440/, 'the old values entered for 4K still count');

    await run('toggleTarget(7, false)');
    assert.equal(now(), JSON.stringify([4, [4], width]), 'back to the one still ticked');
    assert.equal(run('S.data.convert.hp'), 440);
    assert.equal(run('S.data.make.setDirs.join()'), 'up,up,up,up');
    await run('toggleTarget(4, false)');
    assert.equal(run('S.skin.keys'), 4, 'nothing ticked: the picture stays');
});

test('ticking key modes faster than they are read ends on the last one', async () => {
    const { run } = await setup(mania(4, 'k')); // 7K has no section
    const first = run('toggleTarget(7, true)');
    run('toggleTarget(5, true)');
    run('toggleTarget(4, false)');
    await first;
    await run('loadSkinKeys')(5);
    assert.deepEqual([run('S.skin.keys'), run('S.skin.rec.cols.length')], [5, 5]);
    assert.equal(run('S.data.convert.src'), null, 'no 4K receptor stands in for a key mode without files');
});

test('a key mode without files is skipped, not "the same 0 files"', async () => {
    const { fs, run } = await setup(mania(4, 'k') + mania(7, 'gone'));
    await run('loadSkinKeys')(7); // Tweak still holds the 4K receptor
    await run('toggleTarget(4, true)');
    await run('toggleTarget(7, true)');
    await run('askSkin')('convert');
    assert.match(html(run, 'confirm'), /7K: no receptor files found, skipped/);
    await run('convertSkin')();
    const [, four, seven] = fs.text('skin.ini').split('[Mania]');
    assert.match(four, /HitPosition: 400/);
    assert.match(seven, /HitPosition: 432/);
});
