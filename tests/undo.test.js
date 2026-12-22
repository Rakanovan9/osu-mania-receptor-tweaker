const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeImage, fakeSkin, openFakeSkin } = require('./load.js');

const INI = '[General]\r\nName: Test\r\n\r\n[Mania]\r\nKeys: 1\r\nColumnWidth: 70\r\nHitPosition: 432\r\nKeyImage0: k\r\nKeyImage0D: kd\r\n';
const changed = (fs, before) => [...before].filter(([k, v]) => !Buffer.from(v).equals(fs.store.get(k))).map(([k]) => k).sort();

// A 1K skin open in the page, set up to convert to 80 / 400. Every backup gets the same time stamp.
async function setup() {
    const img = await fakeImage(112, 189, 2, 2, 110, 110);
    const fs = fakeSkin({ 'skin.ini': INI, 'k.png': img, 'kd.png': img });
    const before = new Map(fs.store);
    const run = loadPage();
    run('backupStamp = () => "now"');
    run('setMode')('convert');
    await openFakeSkin(run, fs, 1);
    run('Object.assign(S.data.convert, { ncw: 80, nhp: 400, ncwTyped: true })');
    return { fs, before, run };
}
const ok = run => assert.equal(run('S.skin.msg.level'), 'ok', run('S.skin.msg.text'));

test('Undo after Convert restores every byte, once, and survives a key mode switch', async () => {
    const { fs, before, run } = await setup();
    await run('convertSkin')();
    ok(run);
    assert.deepEqual(changed(fs, before), ['k.png', 'kd.png', 'skin.ini']);
    const converted = new Map(fs.store);
    await run('loadSkinKeys')(4);
    assert.match(run('$("barActions").innerHTML'), /onclick="undoSave\(\)"/);

    await run('undoSave')();
    ok(run);
    assert.deepEqual(changed(fs, before), []);
    assert.equal(run('S.skin.undo'), null);
    assert.doesNotMatch(run('$("barActions").innerHTML'), /undoSave/);
    // Same second: the first backup still holds the originals, the converted files went to a new folder
    for (const rel of before.keys()) {
        assert.deepEqual(fs.store.get(`_receptor backup/now/${rel}`), before.get(rel));
        assert.deepEqual(fs.store.get(`_receptor backup/now (2)/${rel}`), converted.get(rel));
    }
});

test('Two saves in the same second keep the originals', async () => {
    const { fs, before, run } = await setup();
    await run('convertSkin')();
    const converted = new Map(fs.store);
    await run('centerSkin')();
    ok(run);
    await run('undoSave')();
    assert.deepEqual(changed(fs, converted), []);
    for (const [rel, bytes] of before) assert.deepEqual(fs.store.get(`_receptor backup/now/${rel}`), bytes);
});

test('Undo after Make restores the replaced files and names the new ones it leaves', async () => {
    const { fs, before, run } = await setup();
    run('setMode')('make');
    run('(c) => Object.assign(S.data.make, { src: c, ab: scanAlphaBounds(c), name: "arrow", pattern: "k" })')(
        await run('readImage')(new Blob([await fakeImage(112, 112, 10, 10, 90, 90)])));
    run('S.cover.on = true');
    await run('makeSkin')();
    ok(run);
    assert.ok(changed(fs, before).includes('k.png'));

    await run('undoSave')();
    ok(run);
    assert.deepEqual(changed(fs, before), []);
    assert.match(run('S.skin.msg.text'), /left in place.*mania-stage-bottom-1k\.png/);
    assert.ok(fs.store.has('mania-stage-bottom-1k.png'));
});

test('Undo after Center restores skin.ini', async () => {
    const { fs, before, run } = await setup();
    await run('centerSkin')();
    assert.deepEqual(changed(fs, before), ['skin.ini']);
    await run('undoSave')();
    ok(run);
    assert.deepEqual(changed(fs, before), []);
});

test('A save that fails half way can be undone, and so can an undo that fails', async () => {
    const { fs, before, run } = await setup();
    const write = fs.write;
    const failOn = rel => { fs.write = async (r, b) => { if (r === rel) throw new Error('disk full'); return write(r, b); }; };
    failOn('kd.png');
    await run('convertSkin')();
    assert.equal(run('S.skin.msg.level'), 'err');
    assert.deepEqual(changed(fs, before), ['k.png']);
    assert.match(run('$("barActions").innerHTML'), /onclick="undoSave\(\)"/);

    failOn('k.png');
    await run('undoSave')();
    assert.equal(run('S.skin.msg.level'), 'err');
    fs.write = write;
    await run('undoSave')();
    ok(run);
    assert.deepEqual(changed(fs, before), []);
});

test('Undo writes nothing when a backup copy cannot be read', async () => {
    const { fs, run } = await setup();
    await run('convertSkin')();
    fs.store.delete('_receptor backup/now/skin.ini');
    const after = new Map(fs.store);
    await run('undoSave')();
    assert.equal(run('S.skin.msg.level'), 'err');
    assert.match(run('S.skin.msg.text'), /backup of skin\.ini is missing/);
    assert.deepEqual(changed(fs, after), []);
    assert.equal(fs.store.size, after.size);
});
