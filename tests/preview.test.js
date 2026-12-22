const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeImage, fakeSkin, openFakeSkin } = require('./load.js');

// 4K at HitPosition 432, widths 70 / 60 / 60 / 70: key 1 has 1x and @2x, key 2 has 1x, key 3 only @2x, key 4 no files
async function openSkin4k() {
    const ini = '[Mania]\nKeys: 4\nColumnWidth: 70,60,60,70\nHitPosition: 432\n' +
        ['a', 'b', 'c', 'none'].map((n, i) => `KeyImage${i}: ${n}\nKeyImage${i}D: ${n}D\n`).join('');
    const fs = fakeSkin({
        'skin.ini': ini,
        'a.png': await fakeImage(112, 189, 2, 2, 110, 110),
        'a@2x.png': await fakeImage(224, 378, 4, 4, 220, 220),
        'b.png': await fakeImage(96, 173, 2, 2, 94, 94),
        'c@2x.png': await fakeImage(192, 346, 4, 4, 188, 188)
    });
    const run = loadPage();
    run('setMode')('convert');
    await openFakeSkin(run, fs, 4);
    run('Object.assign(S.data.convert, { ncw: 80, nhp: 400, ncwTyped: true })');
    return { run, fs };
}
const size = bytes => [...new Uint16Array(bytes.buffer.slice(0, 4))];

test('Tweak names exactly the changed settings that a skin save does not use', async () => {
    const { run } = await openSkin4k();
    const note = () => { run('update()'); return run('skinIgnoredNote(S.data.convert)'); };
    assert.equal(note(), '');
    run('Object.assign(S.data.convert, { offset: 5, keepOverflow: false, oneDir: S.data.convert.srcDir })');
    assert.equal(note(), '');
    run("S.data.convert.oneDir = 'left'");
    assert.equal(note(), 'Rotation only affects the loaded image (Export one file), not the skin.');
    assert.ok(run("$('barNote').innerHTML").includes(note()));
    run("Object.assign(S.data.convert, { crop: 'center', scale: '2x', width: 'note' })");
    assert.equal(note(), 'Rotation, Crop, Input resolution and Output width only affect the loaded image (Export one file), not the skin.');
});

test('the in-game preview shows each column its own file, at the size Convert saves', async () => {
    const { run, fs } = await openSkin4k();
    run("Object.assign(S.data.convert, { crop: 'center', scale: '2x', width: 'note' })");
    const r = run('compute()');
    assert.equal(r.used.from, 'ini');
    // key 4 has no files, so it shows the loaded one (a.png)
    assert.deepEqual([...r.gameNow].map(c => [c.img.width, c.img.height, c.cw]),
        [[112, 189, 70], [96, 173, 60], [192, 346, 60], [112, 189, 70]]);
    assert.equal(r.gameImgs[3], r.gameImgs[0], 'identical files render once');
    const preview = [...r.gameImgs].map(o => [o.w, o.h]);

    await run('convertSkin')();
    assert.equal(run('S.skin.msg.level'), 'ok', run('S.skin.msg.text'));
    assert.deepEqual(preview.slice(0, 3), ['a.png', 'b.png', 'c@2x.png'].map(f => size(fs.store.get(f))));
});

test('rotation keeps the preview on the loaded image', async () => {
    const { run } = await openSkin4k();
    run("S.data.convert.oneDir = 'left'");
    const r = run('compute()');
    assert.equal(r.perFile, false);
    assert.equal(new Set(r.gameNow.map(c => c.img)).size, 1);
});
