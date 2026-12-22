const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./load.js');

const run = loadPage();
const SkinIni = run('SkinIni');
// latin1: one byte per char, so 'é' is the single (non-UTF-8) byte 0xE9
const bytes = text => new Uint8Array(Buffer.from(text, 'latin1'));
const text = ini => Buffer.from(ini.bytes()).toString('latin1');
const BOM = '\xEF\xBB\xBF';

test('untouched lines stay byte-identical', () => {
    for (const eol of ['\r\n', '\n']) {
        const head = `${BOM}// my skin${eol}[General]${eol}Name: Caf\xE9 // keep${eol}${eol}[Mania]${eol}Keys:4${eol}`;
        const tail = `${eol}\t// note: HitPosition: 1${eol}Colour1: 0,0,0`; // no final newline
        const src = `${head}HitPosition: 432${eol}${tail}`;
        const ini = new SkinIni(bytes(src));
        assert.equal(text(ini), src);
        ini.set(ini.mania(4), 'HitPosition', '400');
        assert.equal(text(ini), `${head}HitPosition: 400${eol}${tail}`);
    }
});

test('set replaces every duplicate of a key, whatever its case', () => {
    const ini = new SkinIni(bytes('[Mania]\nKeys: 4\nhitposition: 1\nX: y\nHITPOSITION : 2\n'));
    ini.set(ini.mania(4), 'HitPosition', '400');
    assert.equal(text(ini), '[Mania]\nKeys: 4\nHitPosition: 400\nX: y\nHitPosition: 400\n');
});

test('a missing key is added to its own section, and only that key mode changes', () => {
    const four = '[Mania]\r\nKeys: 4\r\nHitPosition: 402\r\n';
    const seven = '[Mania]\r\nKeys: 7\r\nHitPosition: 402\r\n';
    const ini = new SkinIni(bytes(`${four}\r\n${seven}`));
    ini.set(ini.mania(4), 'ColumnWidth', '50');
    assert.equal(text(ini), `${four}ColumnWidth: 50\r\n\r\n${seven}`);
    ini.set(ini.mania(7), 'HitPosition', '440');
    assert.equal(text(ini), `${four}ColumnWidth: 50\r\n\r\n${seven.replace('402', '440')}`);

    // last line of the file has no newline: the new key must not be glued to it
    const end = new SkinIni(bytes('[Mania]\nKeys: 4'));
    end.set(end.mania(4), 'HitPosition', '400');
    assert.equal(text(end), '[Mania]\nKeys: 4\nHitPosition: 400\n');
});

test('maniaOrAdd appends a section to a file without one', () => {
    const src = `${BOM}[General]\r\nName: Caf\xE9`;
    const ini = new SkinIni(bytes(src));
    const span = ini.maniaOrAdd(4);
    ini.set(span, 'HitPosition', '400');
    assert.equal(text(ini), `${src}\r\n\r\n[Mania]\r\nKeys: 4\r\nHitPosition: 400\r\n`);
    assert.notEqual(new SkinIni(ini.bytes()).mania(4), null);
});

test("osu!'s default receptor names", () => {
    const names = keys => [...run('defaultKeyImages')(keys)].join(' ').replaceAll('mania-key', '');
    assert.equal(names(4), '1 2 2 1');
    assert.equal(names(7), '1 2 1 S 1 2 1');
});

test('skinReceptors reads names, backslash paths and missing values', () => {
    const ini = new SkinIni(bytes('[Mania]\nKeys: 4\nKeyImage0: mania\\keys\\left.png\nKeyImage0D: mania\\keys\\leftD\n'));
    const rec = run('skinReceptors')(ini, 4);
    assert.deepEqual([rec.cols[0].up, rec.cols[0].down], ['mania/keys/left', 'mania/keys/leftD']);
    assert.deepEqual([rec.cols[1].up, rec.cols[1].down], ['mania-key2', 'mania-key2D']);
    assert.deepEqual([...rec.widths], [30, 30, 30, 30]);
    assert.equal(rec.hp, 402);
});

test('a ColumnWidth list shorter than the key count leaves the other columns at 30',
    { todo: 'bug: iniNumbers (index.html:2039) repeats the last value' }, () => {
        const ini = new SkinIni(bytes('[Mania]\nKeys: 4\nColumnWidth: 50,60\n'));
        assert.deepEqual([...run('skinReceptors')(ini, 4).widths], [50, 60, 30, 30]);
    });
