const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeImage, fakeSkin, openFakeSkin } = require('./load.js');

test('Convert rewrites a skin for the new values and backs up the originals', async () => {
    // 70 / 432 at 1x: a 112 px receptor box with 77 px of empty space below
    const img = await fakeImage(112, 189, 2, 2, 110, 110);
    const ini = '[General]\r\nName: Test\r\n\r\n[Mania]\r\nKeys: 1\r\nColumnWidth: 70\r\nHitPosition: 432\r\nKeyImage0: k\r\nKeyImage0D: kd\r\n';
    const fs = fakeSkin({ 'skin.ini': ini, 'k.png': img, 'kd.png': img });
    const run = loadPage();
    run('setMode')('convert');
    await openFakeSkin(run, fs, 1);
    run('Object.assign(S.data.convert, { ncw: 80, nhp: 400, ncwTyped: true })');
    await run('convertSkin')();

    assert.equal(run('S.skin.msg.level'), 'ok', run('S.skin.msg.text'));
    const [w, h] = new Uint16Array(fs.store.get('k.png').buffer.slice(0, 4));
    assert.deepEqual([w, h], [112, 256]); // 80 × 1.6 + (480 - 400) × 1.6
    assert.equal(fs.text('skin.ini'), ini.replace('ColumnWidth: 70', 'ColumnWidth: 80').replace('HitPosition: 432', 'HitPosition: 400'));
    const backup = [...fs.store.keys()].filter(k => k.startsWith('_receptor backup/'));
    assert.deepEqual(backup.map(k => k.split('/').pop()).sort(), ['k.png', 'kd.png', 'skin.ini']);
    assert.deepEqual(fs.store.get(backup.find(k => k.endsWith('/k.png'))), img);
});

test('A current ColumnWidth typed over the skin\'s own is used for every column', async () => {
    const img = await fakeImage(112, 189, 2, 2, 110, 110); // really made for 70 / 432
    const fs = fakeSkin({ 'skin.ini': '[Mania]\nKeys: 2\nColumnWidth: 60,60\nHitPosition: 432\nKeyImage0: a\nKeyImage1: b\n', 'a.png': img, 'b.png': img });
    const run = loadPage();
    run('setMode')('convert');
    await openFakeSkin(run, fs, 2);
    const widths = () => JSON.parse(run("JSON.stringify(S.skin.list.map(e => skinJob(S.data.convert, e, S.skin, usedValues(S.data.convert)).cw))"));
    run("S.data.convert.source = 'ini'");
    assert.deepEqual(widths(), [60, 60]);
    run('S.data.convert.cw = 70');
    assert.deepEqual(widths(), [70, 70]);
    assert.deepEqual(JSON.parse(run('JSON.stringify(compute().gameNow.map(c => c.cw))')), [70, 70]);
});
