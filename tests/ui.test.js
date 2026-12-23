const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeImage, fakeSkin, openFakeSkin } = require('./load.js');

const hidden = (run, id) => run(`$('${id}').classList.contains('hidden')`);
const image = async name => Object.assign(new Blob([await fakeImage(112, 189, 2, 2, 110, 110)], { type: 'image/png' }), { name });
const INI = '[Mania]\nKeys: 4\nColumnWidth: 70\nHitPosition: 432\n' + [0, 1, 2, 3].map(i => `KeyImage${i}: k\nKeyImage${i}D: kd\n`).join('');

async function openSkin(run) {
    const img = await fakeImage(112, 189, 2, 2, 110, 110);
    const fs = fakeSkin({ 'skin.ini': INI, 'k.png': img, 'kd.png': img });
    await openFakeSkin(run, fs, 4);
    return fs;
}

test('the start screen shows until there is something to work on', async () => {
    const run = loadPage();
    assert.equal(run('S.mode'), 'convert');
    assert.deepEqual([hidden(run, 'start'), hidden(run, 'tabs'), hidden(run, 'bar')], [false, true, true]);
    await run('loadFile')(await image('k.png'));
    assert.deepEqual([hidden(run, 'start'), hidden(run, 'tabs'), hidden(run, 'bar')], [true, false, false]);
    run('goStart()');
    assert.deepEqual([hidden(run, 'start'), hidden(run, 'tabs')], [false, false], 'the tabs lead back');
    run("setMode('make')");
    assert.equal(hidden(run, 'start'), false, 'Make has no image yet');
    run("setMode('convert'); removeImage()");
    assert.equal(hidden(run, 'start'), false);
});

test('"More options" counts only hidden settings that differ from their defaults', async () => {
    const run = loadPage();
    await run('loadFile')(await image('k.png'));
    const count = () => run('changedOptions(cur())');
    assert.equal(count(), 0);
    run("Object.assign(cur(), { crop: 'center', scale: '2x' }); S.sharpen = 0.4");
    assert.equal(count(), 3);
    // Make's arrow set switch is in plain view and picks note size itself
    run("setMode('make'); Object.assign(cur(), { rotMode: 'set', width: 'note' }); S.sharpen = 0");
    assert.equal(count(), 0);
});

test('the save bar says what will be saved', async () => {
    const run = loadPage();
    await openSkin(run);
    run('Object.assign(S.data.convert, { ncw: 80, nhp: 400, ncwTyped: true }); update()');
    const text = () => run("$('barText').innerHTML");
    assert.match(text(), /Tweak 2 files in 4K from 70 \/ 432 to 80 \/ 400/);
    await run('toggleTarget(7, true)');
    assert.match(text(), /Tweak the receptors of 4K, 7K to 80 \/ 400/);
    await run('toggleTarget(7, false)');
    await run('askSkin')('convert');
    assert.match(run("$('confirm').innerHTML"), /4K: 2 files from 70 \/ 432 \(skin\.ini\)/);
    await run('convertSkin')();
    assert.match(text(), /^<b>Tweaked 2 files in 4K to 80 \/ 400<\/b><span>Reload the skin in osu!/);
    run('Object.assign(S.data.convert, { nhp: 410 }); update()');
    assert.match(text(), /Tweak 2 files/, 'a change brings the next save back');
});

test('a noteskin build that was overtaken is ignored', async () => {
    const run = loadPage();
    await openSkin(run);
    const builds = [];
    const img = { width: 128, height: 128 };
    const result = name => ({ name, game: 'dance', files: [{ path: 'NoteSkins/dance/x/metrics.ini' }], notes: [name], lanes: Array(4).fill({ note: img, head: img, body: img, tail: img, cap: img, receptor: img, headOffset: 0, tailOffset: 0, noteH: 1 }) });
    run('(build) => { globalThis.etternaSkin = build; }')(
        (sk, keys, opts) => new Promise(done => builds.push(() => done(result(opts.name)))));

    run("setMode('etterna')");
    run("S.skin.etName = 'newer'; S.skin.rec = { ...S.skin.rec }; update()"); // as after a save into the skin
    run('update()'); // nothing changed, so nothing is rebuilt
    assert.equal(builds.length, 2);
    builds[1]();
    await new Promise(setImmediate);
    builds[0]();
    await new Promise(setImmediate);
    assert.equal(run('S.et.result.name'), 'newer');
    assert.match(run("$('barText').innerHTML"), /Set up Etterna like “newer” for 4K/);
    run("S.skin.etName = 'last one'; update()");
    assert.equal(builds.length, 2, 'a new name needs no new build');
    assert.equal(run('S.et.result.files[0].path'), 'NoteSkins/dance/last_one/metrics.ini');
    assert.match(run("$('barText').innerHTML"), /Set up Etterna like “last one”/);
});
