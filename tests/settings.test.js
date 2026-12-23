const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeImage } = require('./load.js');

const read = run => JSON.parse(run('settingsJson()'));
const DEFAULTS = read(loadPage());

test('settings are remembered for the next launch', () => {
    const storage = {};
    const run = loadPage(storage);
    assert.deepEqual(storage, {}, 'nothing is written before a change');
    run(`Object.assign(S, { resize: 'nearest', sharpen: 0.4, aspect: '4:3', skinCenter: true, skinIni: false });
        Object.assign(S.cover, { on: true, start: 10, end: 200, fade: 0, alpha: 50, color: '#ff8800' });
        S.data.make.cw = 99;`);
    run('setMode')('make');

    const next = loadPage(storage);
    assert.deepEqual(read(next), read(run));
    assert.equal(next('S.mode'), 'make');
    assert.equal(next("$('selResize').value"), 'nearest');
    assert.equal(next("$('selSharpen').value"), '0.4');
    assert.equal(next("$('chkCover').checked"), true);
    assert.equal(next("$('inCoverTo').value"), 200);
    assert.equal(next("$('inCoverColor').value"), '#ff8800');
    assert.equal(next('S.data.make.cw'), 75, 'skin.ini values are not remembered');
});

test('bad stored values fall back to the defaults', () => {
    const bad = [
        { mode: 'x', resize: 'x', sharpen: 0.5, aspect: '1:1', skinCenter: 'yes', skinIni: 0, cover: { on: 1, start: -1, end: 481, fade: 101, alpha: 0, color: 'red' } },
        { mode: ['make'], resize: 3, sharpen: '0.4', aspect: ['4:3'], skinCenter: null, skinIni: null, cover: { on: 'true', start: '10', end: null, fade: [], alpha: {}, color: '#fff' } },
        { mode: 'toString', aspect: 'constructor', cover: null },
        null, 5, 'text', []
    ];
    for (const value of bad) assert.deepEqual(read(loadPage({ settings: JSON.stringify(value) })), DEFAULTS, JSON.stringify(value));
    assert.deepEqual(read(loadPage({ settings: '{broken' })), DEFAULTS);
    // One bad value doesn't discard the good ones
    assert.equal(loadPage({ settings: '{"resize":"x","aspect":"5:4"}' })('S.aspect'), '5:4');
});

for (const [suffix, M, size] of [['', 1.6, 112], ['@2x', 3.2, 224]]) {
    test(`Use in Make hands over the extracted ${suffix || '1x'} image`, async () => {
        // 70 / 432: a square receptor box with the HitPosition space below
        const h = size + Math.round(48 * M);
        const bytes = await fakeImage(size, h, 2, 2, size - 2, size - 2);
        const run = loadPage();
        run('setMode')('restore');
        await run('loadFile')(Object.assign(new Blob([bytes], { type: 'image/png' }), { name: `k${suffix}.png` }));
        run(`Object.assign(S.data.restore, { cw: 70, hp: 432, oneDir: 'left', preview: '0:${suffix ? '1x' : '2x'}' });
            Object.assign(S.data.make, { cw: 80, hp: 400, offset: 5 });`);
        const before = run('JSON.stringify(S.data.restore)');
        run('useInMake')();

        assert.equal(run('S.mode'), 'make');
        const make = run('S.data.make');
        assert.deepEqual([make.src.width, make.src.height], [size, size]);
        assert.equal(make.name, `k_extracted_left${suffix}.png`);
        assert.equal(make.srcDir, 'left');
        assert.deepEqual([make.cw, make.hp, make.offset], [80, 400, 5]);
        assert.equal(run('compute().M'), M);
        assert.equal(run('JSON.stringify(S.data.restore)'), before);
    });
}
