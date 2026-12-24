// node --test "tests/*.test.js"
const test = require('node:test');
const assert = require('node:assert');
const { loadPage } = require('./load.js');

const run = loadPage();
// through JSON: objects made inside the page are not deepStrictEqual to this file's
const call = (name, ...args) => JSON.parse(JSON.stringify(run(name)(...args)));

// a real setup, measured in the game
const REAL = {
    ini: { columnwidth: '70,70,70,70', columnstart: '286.67', hitposition: '460', scoreposition: '165', comboposition: '135' },
    noteHeight: 71.77, comboInk: 14, comboBottom: 6.88, upscroll: false,
    osu: { ManiaSpeed: '30', Width: '1600', Height: '900', keys: 'Z C OemComma OemQuestion' }
};
const near = (got, want, within, what) => assert.ok(Math.abs(got - want) <= within, `${what}: ${got}, not ${want}`);

test('osu! to Etterna: the measured case', () => {
    const { values: v, notes } = call('toEtternaSettings', REAL, 4);
    assert.deepStrictEqual(notes, []);
    assert.strictEqual(v.ReceptorSize, 109);
    near(v.NoteFieldX, 0, 0.02, 'NoteFieldX');
    near(v.NoteFieldY, 20.1, 0.05, 'NoteFieldY');
    assert.strictEqual(v.CMod, 903);
    assert.strictEqual(v.JudgmentY, -75);
    assert.strictEqual(v.JudgmentX, 0);
    assert.strictEqual(v.ComboX, 24);
    near(v.ComboY, -96.67, 0.01, 'ComboY'); // its number then ends where osu!'s did, at 135 + 6.88
    near(v.ComboZoom, 0.84, 0.005, 'ComboZoom');
    assert.strictEqual(v.ComboLabel, false);
    assert.strictEqual(v.Reverse, true);
    assert.deepStrictEqual([v.keyCount, v.DisplayWidth, v.DisplayHeight], [4, 1600, 900]);
    assert.deepStrictEqual(v.Keys, ['z', 'c', 'comma', '/']);
});

test('lanes beside the middle take the judgement and combo along', () => {
    const { values: v } = call('toEtternaSettings', { ...REAL, ini: { ...REAL.ini, columnstart: '276.67' } }, 4);
    assert.deepStrictEqual([v.NoteFieldX, v.JudgmentX, v.ComboX], [-10, -10, 14]);
    // Rebirth's lanes, not its judgement, sit half a gap to the left
    const { values: g } = call('toEtternaSettings', { ...REAL, ini: { ...REAL.ini, columnspacing: '10', columnstart: '271.67' } }, 4);
    assert.deepStrictEqual([g.NoteFieldX, g.JudgmentX, g.ComboX], [5, 0, 24]);
});

test('defaults, gaps, upscroll, 7K and keys without an Etterna name', () => {
    const bare = call('toEtternaSettings', { ini: {}, noteHeight: 30, osu: {} }, 4);
    assert.strictEqual(bare.values.ReceptorSize, 47);
    near(bare.values.NoteFieldX, 136 + 60 - 240 * 16 / 9, 0.01, 'NoteFieldX');
    near(bare.values.NoteFieldY, 402 - 15 - 404, 0.01, 'NoteFieldY');
    assert.strictEqual(bare.values.JudgmentY, 60);
    near(bare.values.ComboY, 111 - 240 + 7 + 0.5 + 0.95, 0.01, 'ComboY');
    for (const absent of ['ComboZoom', 'CMod', 'Keys', 'DisplayWidth']) assert.ok(!(absent in bare.values), absent);
    assert.strictEqual(bare.notes.length, 3);

    const ini = { columnwidth: '64', columnspacing: '8', columnstart: '100', hitposition: '420' };
    const four = call('toEtternaSettings', { ...REAL, ini, noteHeight: 40, upscroll: true }, 4).values;
    near(four.NoteFieldX, 100 + (256 + 24) / 2 - 240 * 16 / 9 + 4, 0.01, 'even gap');
    near(four.NoteFieldY, 480 - 420 + 20 - 76, 0.01, 'upscroll');
    assert.deepStrictEqual([four.NoteFieldSpacing, four.Reverse], [8, false]);

    const osu = { ...REAL.osu, keys: 'D1 NumPad2 LShiftKey Space OemSemicolon constructor Up' };
    const seven = call('toEtternaSettings', { ...REAL, ini, osu }, 7);
    near(seven.values.NoteFieldX, 100 + (448 + 48) / 2 - 240 * 16 / 9, 0.01, 'odd gap');
    assert.deepStrictEqual(seven.values.Keys, ['1', 'KP 2', 'left shift', 'space', ';', null, 'up']);
    assert.match(seven.notes.join(' '), /constructor/);
});

test('there and back again', () => {
    for (const upscroll of [false, true]) {
        for (const keys of [4, 7]) {
            const ini = { columnwidth: '70', columnstart: '200', columnspacing: '6', hitposition: '430', scoreposition: '200', comboposition: '150' };
            const osu = { ...REAL.osu, keys: keys === 4 ? 'D F J K' : 'S D F Space J K L' };
            const there = call('toEtternaSettings', { ...REAL, comboBottom: 7, ini, osu, upscroll }, keys).values;
            const back = call('toOsuSettings', there, REAL.noteHeight, keys);
            assert.deepStrictEqual(back.notes, []);
            assert.strictEqual(back.values.upscroll, upscroll);
            assert.deepStrictEqual(back.values.osu, { Width: 1600, Height: 900, ManiaSpeed: 30, keys: osu.keys });
            const got = back.values.ini;
            assert.strictEqual(got.ColumnWidth.split(',').length, keys);
            assert.strictEqual(got.ColumnSpacing.split(',').length, keys - 1);
            // ColumnWidth comes back in steps of 0.64 (one Receptor Size percent)
            near(parseFloat(got.ColumnWidth), 70, 0.32, 'ColumnWidth');
            near(parseFloat(got.ColumnStart), 200, keys * 0.16 + 0.02, 'ColumnStart');
            near(parseFloat(got.HitPosition), 430, 0.02, 'HitPosition');
            near(parseFloat(got.ColumnSpacing), 6, 0.02, 'ColumnSpacing');
            near(parseFloat(got.ScorePosition), 200, 0.02, 'ScorePosition');
            near(parseFloat(got.ComboPosition), 150, 0.05, 'ComboPosition');
            const lower = Object.fromEntries(Object.entries(got).map(([k, v]) => [k.toLowerCase(), v]));
            const again = call('toEtternaSettings', { ...REAL, comboBottom: 7, ini: lower, osu: back.values.osu, upscroll }, keys).values;
            for (const [name, value] of Object.entries(there)) {
                if (typeof value === 'number') near(again[name], value, 0.05, name);
                else assert.deepStrictEqual(again[name], value, name);
            }
        }
    }
});

test('what cannot be converted back is left out and said', () => {
    const { values, notes } = call('toOsuSettings', { ReceptorSize: 100, XMod: 2, Keys: ['z', null, 'comma', '/'] }, 40, 4);
    assert.deepStrictEqual(Object.keys(values.ini), ['ColumnWidth', 'ColumnSpacing']);
    assert.deepStrictEqual(values.osu, {});
    assert.strictEqual(notes.length, 2);
});
