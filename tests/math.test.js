// Expected numbers are worked out from osu!'s rules: 480 units tall, 1.6 px per unit at 1x, 3.2 at @2x.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeImage } = require('./load.js');

const run = loadPage();

// Puts a fake receptor on a tool: w×h, artwork in the square [2, w-2) from `top` down to `top + w - 4`
async function load(mode, w, h, values, { name = 'k.png', top = 2 } = {}) {
    const src = await run('readImage')(new Blob([await fakeImage(w, h, 2, top, w - 2, top + w - 4)]));
    const d = run('S.data')[mode];
    Object.assign(d, { src, name, ab: run('scanAlphaBounds')(src), setImgs: [], guess: null, offset: 0 }, values);
    return d;
}
const out = (d, mode) => Object.fromEntries(run('compute')(d, mode).outputs.map(o => [o.tier, o]));
const size = o => [o.w, o.graphicH ?? o.h, o.pad ?? 0, o.h];

test('strictBox measures the box up from the screen bottom', () => {
    const box = run('strictBox')(224, 80, 420, 1.6); // 128 px box above 96 px of space
    assert.deepEqual([box.start, box.end, box.bottomPadPx], [0, 128, 96]);
});

test('detectSkinScale: from where the art sits, unless the name says @2x', async () => {
    const one = await load('make', 128, 224, {});
    const two = await load('make', 256, 448, {});
    const detect = (name, H, ab) => run('detectSkinScale')(name, H, 80, 420, ab).scale;
    assert.equal(detect('k.png', 224, one.ab), 1.6);
    assert.equal(detect('k.png', 448, two.ab), 3.2);
    assert.equal(detect('k@2x.png', 224, one.ab), 3.2);
});

test('Make 80 / 420: 128 px art and 96 px of space, doubled at @2x, offset too', async () => {
    const d = await load('make', 128, 128, { cw: 80, hp: 420, scale: 'auto' });
    let o = out(d, 'make');
    assert.deepEqual(size(o['1x']), [128, 128, 96, 224]);
    assert.deepEqual(size(o['2x']), [256, 256, 192, 448]);

    d.offset = 10;
    o = out(d, 'make');
    assert.deepEqual([o['1x'].pad, o['2x'].pad], [106, 212]);
    assert.equal(o['1x'].offsetClamped, false);

    d.offset = -100; // 4 px past the screen bottom
    o = out(d, 'make');
    for (const tier of ['1x', '2x']) assert.deepEqual([o[tier].pad, o[tier].h, o[tier].offsetClamped], [0, o[tier].graphicH, true]);
});

test('Convert 70 / 432 to 80 / 400', async () => {
    // 112 px box + 77 px of space
    const d = await load('convert', 112, 189, { cw: 70, hp: 432, source: 'ini', ncw: 80, nhp: 400 });
    const o = out(d, 'convert');
    assert.deepEqual(size(o['1x']), [112, 128, 128, 256]);
    assert.deepEqual(size(o['2x']), [224, 256, 256, 512]);
});

test('Restore gives back a square', async () => {
    const d = await load('restore', 112, 189, { cw: 70, hp: 432, source: 'ini' });
    const o = out(d, 'restore');
    assert.deepEqual([o['1x'].w, o['1x'].h, o['2x'].w, o['2x'].h], [112, 112, 224, 224]);
});

test('guessSkinValues finds the values an image was made for, at 1x and @2x', async () => {
    const guess = async (w, h, name) => {
        const d = await load('restore', w, h, {}, { name });
        const { cw, hp, M } = run('guessSkinValues')(d).best;
        return [cw, hp, M];
    };
    assert.deepEqual(await guess(112, 189, 'k.png'), [70, 432, 1.6]);
    assert.deepEqual(await guess(224, 378, 'k@2x.png'), [70, 432, 3.2]); // 224 px box + 154 px
});

test('cleanStem removes characters Windows does not allow', () => {
    assert.equal(run('cleanStem')('a<b>c:d"e/f|g?h*i. .'), 'a_b_c_d_e_f_g_h_i');
});

test('cleanStem removes backslashes too',
    { todo: 'bug: the regex at index.html:860 has "\\|" (an escaped pipe), so "\\" is not replaced' }, () => {
        assert.equal(run('cleanStem')('a\\b'), 'a_b');
    });

test('keys with the same name get their key number', async () => {
    const d = await load('make', 128, 128, { cw: 80, hp: 420, rotMode: 'set', setDirs: ['left', 'up'], pattern: 'key' });
    const names = run('compute')(d, 'make').outputs.map(o => o.name);
    assert.deepEqual([...names], ['key_1.png', 'key_1@2x.png', 'key_2.png', 'key_2@2x.png']);
    Object.assign(d, { rotMode: 'one', pattern: '' });
});

test('stage width includes the column gaps, and centering splits the rest', () => {
    const v = { columnwidth: '40,50,50,40', columnspacing: '2,4,2' };
    assert.equal(run('stageWidth')(v, 4), 188);
    run('S').aspect = '16:9';
    assert.ok(Math.abs(run('centeredStart')(v, 4) - (480 * 16 / 9 - 188) / 2) < 1e-9);
});

test('coverSpan accepts From below To, and From equal to To', () => {
    const span = (start, end) => {
        Object.assign(run('S.cover'), { start, end });
        return [...run('coverSpan')()];
    };
    assert.deepEqual(span(144, 0), [0, 144]);
    assert.deepEqual(span(100, 100), [100, 101]);
    assert.deepEqual(span(480, 480), [479, 480]);
});
