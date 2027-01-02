// node --test tests/shrink-osu.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { loadPage } = require('./load.js');

const shrinkSource = fs.readFileSync(path.join(__dirname, '..', 'shrink-osu.js'), 'utf8');

function setup() {
    const run = loadPage();
    run(shrinkSource);
    return run;
}

const near = (got, want, within, what) =>
    assert.ok(Math.abs(got - want) <= within, `${what}: got ${got}, want ${want} (±${within})`);

function makeIni(run, text) {
    return run('text => new SkinIni(new TextEncoder().encode(text))')(text);
}

function makeCanvas(run, w, h, rgba = [255, 255, 255, 255]) {
    return run(`(w, h, rgba) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const img = c.getContext('2d').getImageData(0, 0, w, h);
        for (let i = 0; i < img.data.length; i += 4) {
            img.data[i] = rgba[0];
            img.data[i + 1] = rgba[1];
            img.data[i + 2] = rgba[2];
            img.data[i + 3] = rgba[3];
        }
        c.getContext('2d').putImageData(img, 0, 0);
        return c;
    }`)(w, h, rgba);
}

function getPixel(canvas, x, y) {
    const img = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const i = (y * canvas.width + x) * 4;
    return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]];
}

test('shrinkOsuPlan: 1920x1080 -> 1280x720', () => {
    const run = setup();
    const ini = makeIni(run, [
        '[General]',
        'Name: Test Skin',
        '',
        '[Mania]',
        'Keys: 4',
        'ColumnStart: 286.67',
        'ColumnWidth: 70,70,70,70',
        'ColumnSpacing: 6,6,6',
        'ColumnLineWidth: 2,0,2,0,2',
        'HitPosition: 460',
        'ScorePosition: 165',
        'ComboPosition: 135',
        'LightPosition: 440'
    ].join('\n'));

    const plan = JSON.parse(JSON.stringify(run('shrinkOsuPlan')({
        ini, keys: 4, screenW: 1920, screenH: 1080, targetW: 1280, targetH: 720, osuSpeed: 30
    })));

    near(plan.zoom, 720 / 1080, 1e-6, 'zoom');
    near(plan.fullW, 480 * 16 / 9, 1e-6, 'fullW');
    near(plan.innerH, 320, 1e-6, 'innerH');
    near(plan.innerW, 320 * 16 / 9, 1e-6, 'innerW');
    near(plan.marginY, 80, 1e-6, 'marginY');
    near(plan.marginX, (plan.fullW - plan.innerW) / 2, 1e-6, 'marginX');

    assert.deepStrictEqual(plan.widths, [46.67, 46.67, 46.67, 46.67]);
    assert.deepStrictEqual(plan.gaps, [4, 4, 4]);
    assert.deepStrictEqual(plan.columnLineWidth, [1.33, 0, 1.33, 0, 1.33]);
    near(plan.columnStart, plan.marginX + 286.67 * plan.zoom, 0.01, 'columnStart');

    // osu! requires whole numbers for vertical positions
    assert.strictEqual(plan.hitPosition, 387);
    assert.ok(Number.isInteger(plan.hitPosition));
    assert.ok(Number.isInteger(plan.scorePosition));
    assert.ok(Number.isInteger(plan.comboPosition));
    assert.ok(Number.isInteger(plan.lightPosition));
    assert.strictEqual(plan.scorePosition, Math.round(80 + 165 * (2 / 3)));
    assert.strictEqual(plan.comboPosition, Math.round(80 + 135 * (2 / 3)));
    assert.strictEqual(plan.lightPosition, Math.round(80 + 440 * (2 / 3)));
    assert.strictEqual(plan.suggestedSpeed, 20);
    near(plan.stageWidth, 4 * 46.67 + 12, 1e-6, 'stageWidth');
    near(plan.stageCenterX, plan.columnStart + plan.stageWidth / 2, 1e-6, 'stageCenterX');
});

test('shrinkOsuPlan: 1920x1080 -> 1440x900 and defaults', () => {
    const run = setup();
    const ini = makeIni(run, '[Mania]\nKeys: 4\nColumnWidth: 70\nHitPosition: 460\n');
    const plan = JSON.parse(JSON.stringify(run('shrinkOsuPlan')({
        ini, keys: 4, screenW: 1920, screenH: 1080, targetW: 1440, targetH: 900, osuSpeed: 30
    })));

    near(plan.zoom, 900 / 1080, 1e-6, 'zoom');
    near(plan.innerH, 400, 1e-6, 'innerH');
    near(plan.innerW, 400 * (1440 / 900), 1e-6, 'innerW');
    near(plan.marginY, 40, 1e-6, 'marginY');
    assert.deepStrictEqual(plan.widths, [58.33, 58.33, 58.33, 58.33]);
    assert.strictEqual(plan.hitPosition, Math.round(40 + 460 * (900 / 1080)));
    assert.strictEqual(plan.lightPosition, null);
    assert.strictEqual(plan.columnLineWidth, null);
    assert.strictEqual(plan.suggestedSpeed, 25);
});

test('shrinkOsuPlan: rejects invalid dimensions', () => {
    const run = setup();
    const ini = makeIni(run, '[Mania]\nKeys: 4\n');
    const call = args => run('shrinkOsuPlan')({ ini, keys: 4, ...args });

    assert.throws(() => call({ screenW: 0, screenH: 1080, targetW: 1280, targetH: 720 }));
    assert.throws(() => call({ screenW: 1920, screenH: 1080, targetW: 1280, targetH: 200 }));
    assert.throws(() => call({ screenW: 1920, screenH: 1080, targetW: 2000, targetH: 720 }));
    assert.throws(() => call({ screenW: 1920, screenH: 1080, targetW: 1280, targetH: 1080 }));
});

test('shrinkStageBottom: black outer border and transparent inner hole', () => {
    const run = setup();
    const ini = makeIni(run, '[Mania]\nKeys: 4\nColumnStart: 286.67\nColumnWidth: 70\nHitPosition: 460\n');
    const plan = run('shrinkOsuPlan')({
        ini, keys: 4, screenW: 1920, screenH: 1080, targetW: 1280, targetH: 720, osuSpeed: 30
    });

    for (const scale of [1, 2]) {
        const halfW = Math.ceil(Math.max(plan.stageCenterX, plan.fullW - plan.stageCenterX)) + 2;
        const c = run('shrinkStageBottom')(plan, { scale });
        assert.strictEqual(c.width, Math.round(2 * halfW * scale));
        assert.strictEqual(c.height, Math.round(480 * scale));

        // Outer border pixels are opaque black
        assert.deepStrictEqual(getPixel(c, 0, 0), [0, 0, 0, 255]);
        assert.deepStrictEqual(getPixel(c, c.width - 1, c.height - 1), [0, 0, 0, 255]);
        assert.deepStrictEqual(getPixel(c, Math.floor(c.width / 2), 1), [0, 0, 0, 255]);
        assert.deepStrictEqual(getPixel(c, Math.floor(c.width / 2), c.height - 2), [0, 0, 0, 255]);
        assert.deepStrictEqual(getPixel(c, 2, Math.floor(c.height / 2)), [0, 0, 0, 255]);
        assert.deepStrictEqual(getPixel(c, c.width - 3, Math.floor(c.height / 2)), [0, 0, 0, 255]);

        // Inner screen hole is transparent
        const leftScreen = halfW - plan.stageCenterX;
        const cx = Math.round((leftScreen + plan.marginX + plan.innerW / 2) * scale);
        const cy = Math.round((plan.marginY + plan.innerH / 2) * scale);
        assert.strictEqual(getPixel(c, cx, cy)[3], 0);
        const hx0 = Math.round((leftScreen + plan.marginX) * scale) + 1;
        const hy0 = Math.round(plan.marginY * scale) + 1;
        assert.strictEqual(getPixel(c, hx0, hy0)[3], 0);
    }
});

test('shrinkReceptorImage: exact dimensions for 1x and @2x', () => {
    const run = setup();
    for (const scale of [1, 2]) {
        const M = 1.6 * scale;
        const oldCw = 70;
        const oldHp = 460;
        const newCw = 46.67;
        const newHp = 387;
        const oldPad = Math.round((480 - oldHp) * M);
        const artH = Math.round(64 * scale);
        const src = makeCanvas(run, Math.round(oldCw * M), artH + oldPad);

        const out = run('shrinkReceptorImage')(src, { oldCw, oldHp, newCw, newHp, scale });
        const expectedW = Math.round(newCw * M);
        const expectedArtH = Math.round(artH * (newCw / oldCw));
        const expectedPad = Math.round((480 - newHp) * M);
        assert.strictEqual(out.width, expectedW);
        assert.strictEqual(out.height, expectedArtH + expectedPad);
    }
});

test('shrinkOsuSkin: end-to-end ini, StageBottom and receptor images', async () => {
    const run = setup();
    const iniText = [
        '[General]',
        'Name: My Mania Skin',
        'Version: latest',
        '',
        '[Mania]',
        'Keys: 4',
        'ColumnStart: 286.67',
        'ColumnWidth: 70,70,70,70',
        'ColumnSpacing: 4,4,4',
        'ColumnLineWidth: 2,0,2,0,2',
        'HitPosition: 460',
        'ScorePosition: 165',
        'ComboPosition: 135',
        'LightPosition: 440',
        'KeyImage0: mania-key1',
        'KeyImage1: mania-key2',
        'KeyImage2: mania-key2',
        'KeyImage3: mania-key1',
        'KeyImage0D: mania-key1D',
        'KeyImage1D: mania-key2D',
        'KeyImage2D: mania-key2D',
        'KeyImage3D: mania-key1D'
    ].join('\r\n') + '\r\n';

    const ini = makeIni(run, iniText);
    const rec = run('skinReceptors')(ini, 4);
    const imgs = new Map([
        ['mania-key1|1', { canvas: makeCanvas(run, 112, 100), relPath: 'mania-key1.png' }],
        ['mania-key1|2', { canvas: makeCanvas(run, 224, 200), relPath: 'mania-key1@2x.png' }],
        ['mania-key1d|1', { canvas: makeCanvas(run, 112, 100), relPath: 'mania-key1D.png' }],
        ['mania-key2|1', { canvas: makeCanvas(run, 112, 100), relPath: 'mania-key2.png' }],
        ['mania-key2d|2', { canvas: makeCanvas(run, 224, 200), relPath: 'mania-key2D@2x.png' }]
    ]);

    const res = await run('shrinkOsuSkin')({
        skin: { ini, name: 'My Mania Skin', rec },
        keys: 4,
        newName: 'My Mania Skin (720p)',
        screenW: 1920,
        screenH: 1080,
        targetW: 1280,
        targetH: 720,
        osuSpeed: 30,
        readImg: async (base, is2x) => imgs.get(`${base.toLowerCase()}|${is2x ? 2 : 1}`) || null
    });

    const outIni = run('bytes => new SkinIni(bytes)')(res.iniBytes);
    const gen = outIni.values(outIni.sections().find(s => s[0].toLowerCase() === 'general').slice(1));
    assert.strictEqual(gen.name, 'My Mania Skin (720p)');

    const v = outIni.values(outIni.mania(4));
    assert.strictEqual(v.columnwidth, '46.67,46.67,46.67,46.67');
    assert.strictEqual(v.columnspacing, '2.67,2.67,2.67');
    assert.strictEqual(v.columnlinewidth, '1.33,0,1.33,0,1.33');
    assert.strictEqual(v.columnstart, String(res.plan.columnStart));
    assert.strictEqual(v.hitposition, '387');
    assert.strictEqual(v.scoreposition, String(res.plan.scorePosition));
    assert.strictEqual(v.comboposition, String(res.plan.comboPosition));
    assert.strictEqual(v.lightposition, String(res.plan.lightPosition));
    assert.strictEqual(v.stagebottom, 'mania-stage-bottom-4k-small');
    assert.ok(/^\d+$/.test(v.hitposition));
    assert.ok(/^\d+$/.test(v.scoreposition));
    assert.ok(/^\d+$/.test(v.comboposition));
    assert.ok(/^\d+$/.test(v.lightposition));

    const paths = Array.from(res.files, f => f.path).sort();
    assert.deepStrictEqual(paths, [
        'mania-key1.png',
        'mania-key1@2x.png',
        'mania-key1D.png',
        'mania-key2.png',
        'mania-key2D@2x.png',
        'mania-stage-bottom-4k-small.png',
        'mania-stage-bottom-4k-small@2x.png'
    ]);

    // overrides include skin.ini + all generated PNGs as Uint8Array bytes
    assert.strictEqual(res.overrides[0].path, 'skin.ini');
    assert.strictEqual(res.overrides.length, res.files.length + 1);
    for (const o of res.overrides) {
        assert.ok(o.bytes?.constructor?.name === 'Uint8Array' && o.bytes.byteLength > 0, `override ${o.path}`);
    }

    // Verify receptor PNG dimensions were shrunk properly
    const key1 = res.files.find(f => f.path === 'mania-key1.png').canvas;
    const key1x2 = res.files.find(f => f.path === 'mania-key1@2x.png').canvas;
    assert.strictEqual(key1.width, Math.round(46.67 * 1.6));
    assert.strictEqual(key1x2.width, Math.round(46.67 * 3.2));
});

test('shrinkOsuSkin: splits shared KeyImage when columns have different widths', async () => {
    const run = setup();
    const ini = makeIni(run, [
        '[General]',
        'Name: Split Test',
        '[Mania]',
        'Keys: 4',
        'ColumnWidth: 70,80,80,70',
        'HitPosition: 450',
        'KeyImage0: shared-key',
        'KeyImage1: shared-key',
        'KeyImage2: shared-key',
        'KeyImage3: shared-key'
    ].join('\n'));

    const res = await run('shrinkOsuSkin')({
        skin: { ini, name: 'Split Test', rec: run('skinReceptors')(ini, 4) },
        keys: 4,
        newName: 'Split Test (Small)',
        screenW: 1920,
        screenH: 1080,
        targetW: 1280,
        targetH: 720,
        osuSpeed: 28,
        readImg: async (base, is2x) => (!is2x && base === 'shared-key')
            ? { canvas: makeCanvas(run, 112, 96), relPath: 'shared-key.png' }
            : null
    });

    const outIni = run('bytes => new SkinIni(bytes)')(res.iniBytes);
    const v = outIni.values(outIni.mania(4));
    assert.strictEqual(v.keyimage0, 'shared-key');
    assert.strictEqual(v.keyimage1, 'shared-key-k4c1');
    assert.strictEqual(v.keyimage2, 'shared-key-k4c1'); // same width as col 1, reused
    assert.strictEqual(v.keyimage3, 'shared-key');      // same width as col 0, reused

    const recFiles = Array.from(res.files, f => f.path).filter(p => p.includes('shared-key')).sort();
    assert.deepStrictEqual(recFiles, ['shared-key-k4c1.png', 'shared-key.png']);
});
