// Judgement images both ways: which files are read, the sheet's cells and the sizes on screen.
const test = require('node:test');
const assert = require('node:assert');
const { loadPage, fakeImage, fakeSkin } = require('./load.js');

const run = loadPage();
const png = (w, h, l = 0, t = 0, r = w, b = h) => fakeImage(w, h, l, t, r, b);
const plain = x => JSON.parse(JSON.stringify(x)); // values made inside the page's realm
const NAMES = ['300g', '300', '200', '100', '50', '0'].map(j => `mania-hit${j}`);

async function toEtterna(files, ini = '[Mania]\nKeys: 4\n', name = 'My skin') {
    const fs = fakeSkin({ 'skin.ini': ini, ...files });
    fs.write = async () => assert.fail('the skin was written to');
    const parsed = run('b => new SkinIni(b)')(await fs.read('skin.ini'));
    return run('judgementsToEtterna')({ fs, ini: parsed }, 4, { name });
}

// Width and height of what is visible inside a rectangle of a canvas, and its offset from that rectangle's centre
function ink(c, top = 0, h = c.height, left = 0, w = c.width) {
    const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
    const xs = [], ys = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (data[((top + y) * c.width + left + x) * 4 + 3] > 128) { xs.push(x); ys.push(y); }
    }
    if (!xs.length) return null;
    const [l, r, t, b] = [Math.min(...xs), Math.max(...xs) + 1, Math.min(...ys), Math.max(...ys) + 1];
    return { w: r - l, h: b - t, x: (l + r - w) / 2, y: (t + b - h) / 2 };
}
const rows = c => NAMES.map((_, i) => ink(c, i * c.height / 6, c.height / 6));

async function sheetBytes(c) {
    return new Uint8Array(await (await new Promise(done => c.toBlob(done))).arrayBuffer());
}

test('default names, sizes in osu! units, centred on the image box, tight even cells', async () => {
    const files = {};
    for (const n of NAMES) files[`${n}.png`] = await png(160, 64); // 100 × 40 units
    // @2x wins over 1x: 320×128 is 100 × 40 units; its ink is off centre, 16 px (5 units) wide at the left
    files['mania-hit0@2x.png'] = await png(320, 128, 0, 0, 16, 128);
    const res = await toEtterna(files);
    assert.strictEqual(res.path, 'Assets/Judgments/My_skin 1x6 (Doubleres).png');
    assert.deepStrictEqual([res.canvas.width, res.canvas.height], [200, 6 * 80]);
    assert.deepStrictEqual(rows(res.canvas)[0], { w: 200, h: 80, x: 0, y: 0 });
    assert.deepStrictEqual(rows(res.canvas)[5], { w: 10, h: 80, x: -95, y: 0 });
    assert.deepStrictEqual(plain(res.notes), []);
});

test('custom names from [Mania], missing images, and a name Etterna reads no hints in', async () => {
    const res = await toEtterna({ 'j/great.png': await png(32, 16), 'mania-hit200.png': await png(320, 160) },
        '[Mania]\nKeys: 4\nHit200: j\\great\n', 'a 2x6 (Doubleres)');
    assert.strictEqual(res.path, 'Assets/Judgments/a_2x6 1x6 (Doubleres).png');
    assert.deepStrictEqual([res.canvas.width, res.canvas.height], [40, 6 * 20]);
    assert.strictEqual(rows(res.canvas).filter(Boolean).length, 1);
    assert.ok(res.notes.includes('mania-hit300: no image found; left blank.'));
});

test('an animation uses its first frame that is not blank', async () => {
    const res = await toEtterna({
        'mania-hit300-0.png': await png(1, 1), 'mania-hit300-1.png': await png(64, 32, 0, 0, 0, 0),
        'mania-hit300-2.png': await png(64, 32), 'mania-hit300.png': await png(320, 320)
    });
    assert.deepStrictEqual(rows(res.canvas)[1], { w: 80, h: 40, x: 0, y: 0 });
    assert.ok(res.notes.includes('mania-hit300: animated; one frame is used.'));
});

test('all blank stays blank, on purpose, in a 2 px wide sheet', async () => {
    const files = { 'mania-hit300g-0.png': await png(1, 1), 'mania-hit300g-1.png': await png(1, 1), 'mania-hit300g.png': await png(64, 32) };
    for (const n of NAMES.slice(1)) files[`${n}.png`] = await png(1, 1);
    const res = await toEtterna(files);
    assert.deepStrictEqual([res.canvas.width, res.canvas.height], [2, 12]);
    assert.strictEqual(ink(res.canvas), null);
    assert.ok(res.notes.includes('mania-hit300g: blank in the skin (usually to hide it); kept blank.'));
});

test('a sheet that would pass 2048 px is scaled down as a whole', async () => {
    const res = await toEtterna({ 'mania-hit300.png': await png(320, 640), 'mania-hit0.png': await png(64, 32) });
    assert.ok(res.canvas.height <= 2048);
    assert.ok(res.notes.some(n => n.includes('scaled down')));
    const [, big, , , , small] = rows(res.canvas);
    assert.ok(Math.abs(big.h / small.h - 20) < 1.5, `${big.h} / ${small.h}`);
});

test('to osu! and back keeps the size within 1 px', async () => {
    const files = { 'mania-hit300.png': await png(200, 100, 20, 10, 180, 71), 'mania-hit50@2x.png': await png(400, 120, 0, 0, 400, 101) };
    const first = await toEtterna(files);
    const osu = await run('judgementsToOsu')(await sheetBytes(first.canvas), 'C:\\x\\My_skin 1x6 (doubleRes).png');
    assert.deepStrictEqual(plain(osu.files.map(f => f.path)), NAMES.map(n => `${n}@2x.png`));
    assert.deepStrictEqual(plain(osu.notes), []);
    // 160 × 61 px at 1x = 100 × 38.1 units = 320 × 122 px at @2x
    const got = ink(osu.files[1].canvas);
    assert.ok(Math.abs(got.w - 320) <= 2 && Math.abs(got.h - 122) <= 2, JSON.stringify(got));
    const back = {};
    for (const f of osu.files) back[f.path] = await sheetBytes(f.canvas);
    const second = await toEtterna(back);
    const before = rows(first.canvas), after = rows(second.canvas);
    for (const i of [1, 4]) {
        for (const k of ['w', 'h', 'x', 'y']) assert.ok(Math.abs(before[i][k] - after[i][k]) <= 1, `${i} ${k}: ${before[i][k]} → ${after[i][k]}`);
    }
});

test('a 2x6 sheet gives the left column; without "(doubleres)" a px is a unit', async () => {
    const sheet = await png(200, 120, 10, 0, 30, 120);
    const res = await run('judgementsToOsu')(sheet, 'two 2x6.png');
    assert.deepStrictEqual([res.files[0].canvas.width, res.files[0].canvas.height], [320, 64]);
    assert.strictEqual(ink(res.files[0].canvas).w, 64);
    assert.ok(res.notes[0].includes('left (early) column'));
});

test('other layouts and unreadable files are refused', async () => {
    const bytes = await png(60, 60);
    await assert.rejects(run('judgementsToOsu')(bytes, 'x 1x5.png'), /has a 1x5 layout/);
    await assert.rejects(run('judgementsToOsu')(bytes, 'x.png'), /no layout in its name/);
});

test('leftovers are the frames and variants of the default names', () => {
    const hide = ['mania-hit300g-0.png', 'Mania-Hit300G-12@2X.PNG', 'mania-hit300.png', 'mania-hit0@2x.png', 'mania-hit50-1.png'];
    const keep = ['mania-hit3000.png', 'mania-hit300g-a.png', 'hit300-0.png', 'mania-hit100.jpg', 'mania-note1.png', 'mania-hit100.png.bak'];
    assert.deepStrictEqual(plain(run('judgementLeftovers')([...hide, ...keep])), hide);
});
