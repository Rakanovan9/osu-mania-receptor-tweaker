// The "Etterna → osu!" screen: what it saves as an .osk and how its choices change that.
const test = require('node:test');
const assert = require('node:assert');
const { loadPage, fakeImage, fakeSkin } = require('./load.js');

const png = (w, h, l = 0, t = 0, r = w, b = h) => fakeImage(w, h, l, t, r, b);
const plain = x => JSON.parse(JSON.stringify(x)); // values made inside the page's realm

// A 64 wide note in four colours below each other, only its top half filled
function noteGrid() {
    const colours = [[220, 40, 40], [40, 80, 220], [150, 60, 210], [230, 200, 40]];
    const px = new Uint8Array(64 * 256 * 4);
    for (let y = 0; y < 256; y++) if (y % 64 < 32) for (let x = 0; x < 64; x++) px.set([...colours[y >> 6], 255], (y * 64 + x) * 4);
    return new Uint8Array(Buffer.concat([Buffer.from(new Uint16Array([64, 256]).buffer), Buffer.from(px)]));
}

async function etternaFiles() {
    const files = {};
    for (const [game, name] of [['dance', 'Mine'], ['dance', 'Other'], ['kb7', 'Seven']]) {
        const dir = `NoteSkins/${game}/${name}/`;
        files[`${dir}metrics.ini`] = '[NoteDisplay]\nTapNoteNoteColorTextureCoordSpacingY=0.25\nTapNoteNoteColorCount=4\n';
        files[`${dir}Fallback Tap Note 1x4.png`] = noteGrid();
        files[`${dir}Fallback Receptor.png`] = await png(64, 64, 8, 8, 56, 56);
        files[`${dir}Fallback Hold Body Active.png`] = await png(64, 32);
        files[`${dir}Fallback Hold Bottomcap Active.png`] = await png(64, 32);
    }
    files['NoteSkins/dance/Broken/Fallback Tap Note.lua'] = 'return Def.Model { Meshes = "m.txt" }';
    files['Assets/Judgments/Mine 1x6.png'] = await png(64, 384);
    return files;
}

// ReceptorSize 50: half-size lanes, which convert four times as fast
const VALUES = {
    keyCount: 4, NoteSkin: 'mine', Judgment: 'Assets/Judgments/Mine 1x6.png', ReceptorSize: 50, NoteFieldX: 0, NoteFieldY: 0,
    NoteFieldSpacing: 0, JudgmentY: 0, ComboY: 30, Reverse: true, CMod: 900, DisplayWidth: 1600, DisplayHeight: 900, Keys: ['z', 'x', 'comma', 'period']
};

// A page on the "from" side, with a fake Etterna behind window.pywebview.api
async function open({ values = {}, info = {}, slow } = {}) {
    const run = loadPage();
    const files = await etternaFiles();
    const zips = [];
    run('z => { globalThis.JSZip = z }')(class {
        constructor() { this.files = {}; zips.push(this.files); }
        file(path, data) { this.files[path] = data; }
        async generateAsync() { return {}; }
    });
    const api = {
        etterna_list: async rel => ({ files: Object.keys(files).filter(p => p.startsWith(`${rel}/`) && !p.slice(rel.length + 1).includes('/')).map(p => p.slice(rel.length + 1)) }),
        etterna_read: async rel => {
            await slow?.(rel);
            const f = files[rel];
            return f === undefined ? null : Buffer.from(f).toString('base64');
        }
    };
    run('api => { globalThis.pywebview = { api }; globalThis.saved = []; downloadBlob = async (b, name) => (saved.push(name), true); }')(api);
    const all = {
        found: true, folder: 'E:\\Etterna', noteskins: { dance: ['Broken', 'Mine', 'Other'], kb7: ['Seven'] },
        values: { 4: { ...VALUES, ...values }, 7: { keyCount: 7, NoteSkin: 'Seven' } }, ...info
    };
    run('info => { S.mode = "etterna"; S.et.way = "from"; S.et.info = info; }')(run('JSON.parse')(JSON.stringify(all)));
    const page = {
        run, files, zips,
        $: id => run('$')(id),
        async settle() {
            for (let i = 0; i < 500 && !run('FE.result || FE.error'); i++) await new Promise(setImmediate);
            assert.ok(run('FE.result || FE.error'), 'the conversion did not end');
        },
        async set(choice) {
            run('c => setFromEtterna(c)')(choice);
            await page.settle();
        },
        // Saves, and reads the .osk back: its files and its [Mania] section
        async save() {
            zips.length = 0;
            await run('saveOsk')();
            const zip = zips[0];
            const ini = run('b => new SkinIni(b)')(zip['skin.ini']);
            const [mania, ...more] = ini.manias();
            assert.strictEqual(more.length, 0);
            return { zip, ini, v: ini.values(mania.span), all: plain(ini.allValues(mania.span)), name: run('saved').at(-1) };
        }
    };
    run('update()');
    await page.settle();
    return page;
}

const imageNames = v => Object.keys(v).filter(k => /^(keyimage|noteimage)\d/.test(k)).map(k => v[k]);
// Alpha in the middle column of a saved image
function alphaAt(bytes, y) {
    const [w, h] = new Uint16Array(bytes.slice(0, 4).buffer);
    return bytes[4 + ((y < 0 ? h + y : y) * w + (w >> 1)) * 4 + 3];
}

test('the .osk holds skin.ini, every image it names in both sizes, and the judgements', async () => {
    const page = await open();
    const { zip, ini, v, all, name } = await page.save();
    assert.strictEqual(name, 'Mine.osk');
    assert.deepStrictEqual(plain(ini.values(ini.sections()[0].slice(1))), { name: 'Mine', version: '2.5' });
    assert.ok(Object.values(all).every(list => list.length === 1), 'a key is listed twice');
    assert.strictEqual(v.keys, '4');
    assert.strictEqual(v.columnwidth, '32,32,32,32');
    assert.strictEqual(v.hitposition, '420'); // 404 + half a note
    assert.strictEqual(v.scoreposition, '240');
    assert.match(v.comboposition, /^\d+$/); // osu! ignores decimals here
    assert.strictEqual(v.upsidedown, undefined);
    assert.ok(imageNames(v).length === 24);
    for (const n of imageNames(v)) assert.ok(zip[`${n}@2x.png`] && zip[`${n}.png`], n);
    for (const j of ['300g', '300', '200', '100', '50', '0']) assert.ok(zip[`mania-hit${j}@2x.png`] && zip[`mania-hit${j}.png`], j);
    // osu!'s default stage art: one clear pixel each. The health bar is a strip of our own
    const hidden = ['mania-stage-left', 'mania-stage-right', 'mania-stage-bottom', 'mania-stage-light', 'mania-stage-hint', 'mania-warningarrow',
        'lightingN', 'lightingL', 'comboburst-mania', 'scorebar-bg'].map(n => `${n}.png`);
    for (const n of hidden) assert.deepStrictEqual([...zip[n]], [1, 0, 1, 0, 0, 0, 0, 0], n);
    assert.strictEqual(v.judgementline, '0');
    assert.deepStrictEqual(['@2x', ''].map(t => [...new Uint16Array(zip[`scorebar-colour${t}.png`].slice(0, 4).buffer)]), [[1280, 20], [640, 10]]);
    const named = new Set([...hidden, 'scorebar-colour.png', ...imageNames(v).map(n => `${n}.png`)]);
    assert.ok(Object.keys(zip).every(p => p === 'skin.ini' || /^mania-hit/.test(p) || named.has(p.replace('@2x', ''))), 'a file nothing uses');

    // The page's own reading of an osu! skin finds every image
    const skin = fakeSkin(zip);
    const read = await page.run('etternaSkin')({ fs: skin, ini }, 4, { name: 'x' });
    assert.ok(!read.notes.some(n => /no .*image|not a readable/.test(n)), read.notes.join('; '));
});

test('the panel says what is set and what to set by hand', async () => {
    const page = await open();
    assert.strictEqual(page.$('selEtSkin').value, 'Mine'); // the one Etterna uses
    assert.strictEqual(page.$('etFromFolder').textContent, 'E:\\Etterna');
    assert.strictEqual(page.$('hintEtPlace').textContent, 'ColumnWidth 32, HitPosition 420');
    for (const line of ['Scroll speed 14', 'Screen size 1600×900', 'Keys Z X , .']) assert.ok(page.$('etYoursList').innerHTML.includes(line), line);
    assert.match(page.$('barText').innerHTML, /Save “Mine” as a new osu! skin for 4K/);
    assert.doesNotMatch(page.$('etFromNotes').innerHTML, /Explosions|one image per lane/);
});

test('each switch leaves its part out, or is off with a reason', async () => {
    const page = await open();
    await page.set({ judge: false });
    let { zip, v } = await page.save();
    assert.ok(!Object.keys(zip).some(p => p.startsWith('mania-hit')));
    page.$('chkEtPlace').checked = false;
    await page.set({ place: false });
    ({ v } = await page.save());
    assert.strictEqual(v.hitposition, '402');
    assert.strictEqual(v.scoreposition, undefined);

    const none = await open({ values: { Judgment: undefined, ReceptorSize: undefined } });
    for (const id of ['chkEtJudge', 'chkEtPlace']) assert.ok(none.$(id).disabled && !none.$(id).checked, id);
    assert.match(none.$('hintEtJudge').textContent, /isn’t known/);
    assert.match(none.$('hintEtPlace').textContent, /aren’t known/);
    ({ zip, v } = await none.save());
    assert.strictEqual(v.columnwidth, '64,64,64,64');
    assert.strictEqual(v.hitposition, '402');

    const bad = await open({ values: { Judgment: 'Assets/Judgments/Odd 3x4.png' } });
    assert.ok(bad.$('chkEtJudge').disabled);
    assert.match(bad.$('hintEtJudge').textContent, /could not be read/);
});

test('7K has its own noteskins and saves a 7K section only', async () => {
    const page = await open();
    assert.strictEqual(page.run('S.skin = { keys: 7 }, feKeys()'), 7); // the open skin is on 7K
    page.run('S.skin = null');
    assert.strictEqual(page.run('feKeys()'), 4);
    await page.set({ keys: 7 });
    assert.strictEqual(page.$('selEtSkin').value, 'Seven');
    const { v, name } = await page.save();
    assert.strictEqual(name, 'Seven.osk');
    assert.strictEqual(v.keys, '7');
    assert.strictEqual(v.columnwidth.split(',').length, 7);
});

test('the colours are the noteskin\'s own, and the chosen one is saved', async () => {
    const page = await open();
    const html = page.$('etSwatches').innerHTML;
    for (const label of ['Red, colour 1 of 4', 'Blue, colour 2 of 4', 'Purple, colour 3 of 4', 'Yellow, colour 4 of 4']) assert.ok(html.includes(label), label);
    const red = (await page.save()).zip['mania/Mine/note1@2x.png'];
    await page.set({ colour: 1 });
    const blue = (await page.save()).zip['mania/Mine/note1@2x.png'];
    const pixel = b => [...b.slice(4 + 50 * 4, 4 + 50 * 4 + 3)];
    assert.ok(pixel(red)[0] > 200 && pixel(blue)[2] > 200);
    await page.set({ name: 'Other' });
    assert.strictEqual(page.run('FE.colour'), 0);
});

test('an unreadable noteskin says why and cannot be saved', async () => {
    const page = await open();
    await page.set({ name: 'Broken' });
    assert.match(page.$('etMsg').innerHTML, /3D models/);
    assert.match(page.$('barActions').innerHTML, /disabled/);
    assert.ok(!page.$('selEtSkin').disabled);
    await page.run('saveOsk')();
    assert.strictEqual(page.run('saved.length'), 0);
    await page.set({ name: 'Mine' });
    assert.doesNotMatch(page.$('barActions').innerHTML, /disabled/);
});

test('a slower, older conversion never replaces a newer one', async () => {
    let release;
    const gate = new Promise(done => { release = done; });
    let hold = false;
    const page = await open({ slow: rel => hold && rel.includes('/Other/') ? gate : null });
    hold = true;
    page.run('setFromEtterna({ name: "Other" })');
    assert.match(page.$('etMsg').innerHTML, /Reading the noteskin…/);
    assert.match(page.$('barActions').innerHTML, /disabled/);
    await page.set({ name: 'Mine' });
    release();
    for (let i = 0; i < 100; i++) await new Promise(setImmediate);
    assert.strictEqual(page.run('FE.result.name'), 'Mine');
});

test('upscroll: UpsideDown, and images that osu!\'s mirroring shows as Etterna does', async () => {
    const down = (await (await open()).save()).zip;
    const { zip, v } = await (await open({ values: { Reverse: false } })).save();
    assert.strictEqual(v.upsidedown, '1');
    assert.strictEqual(v.keyflipwhenupsidedown, '1');
    assert.strictEqual(v.noteflipwhenupsidedown, '1');
    assert.strictEqual(v.hitposition, '420'); // Etterna's 76 from the top is 404 from the bottom, mirrored
    // The note's filled top half is stored at the bottom: osu! turns it back
    const note = 'mania/Mine/note1@2x.png';
    assert.ok(alphaAt(down[note], 5) > 200 && alphaAt(down[note], -5) < 10);
    assert.ok(alphaAt(zip[note], 5) < 10 && alphaAt(zip[note], -5) > 200);
});

test('without Etterna the side shows nothing to save', async () => {
    const run = loadPage();
    run('S.mode = "etterna"; S.et.way = "from"; S.et.info = { found: false }; update()');
    const $ = run('$');
    assert.ok($('etFrom').classList.contains('hidden'));
    assert.ok($('bar').classList.contains('hidden'));
    assert.ok($('etBox').classList.contains('hidden'));
    assert.ok(!$('etNone').classList.contains('hidden'));
});

test('editable skin name updates skin.ini, bar text and .osk filename without rebuilding', async () => {
    const page = await open();
    const buildId = page.run('FE.id');
    assert.strictEqual(page.$('inEtFromName').value, 'Mine');

    page.run('setFromEtterna({ skinName: "Mine (red)" })');
    assert.strictEqual(page.run('FE.id'), buildId, 'renaming should not rebuild images');
    assert.strictEqual(page.$('inEtFromName').value, 'Mine (red)');
    assert.match(page.$('barText').innerHTML, /Save “Mine \(red\)” as a new osu! skin for 4K/);

    let saved = await page.save();
    assert.strictEqual(saved.name, 'Mine (red).osk');
    assert.strictEqual(saved.ini.values(saved.ini.sections()[0].slice(1)).name, 'Mine (red)');

    // Newlines are stripped to keep skin.ini single-line
    page.run('setFromEtterna({ skinName: "Mine\\nCustom" })');
    saved = await page.save();
    assert.strictEqual(saved.ini.values(saved.ini.sections()[0].slice(1)).name, 'Mine Custom');

    // Empty input falls back to the Etterna noteskin name
    page.run('setFromEtterna({ skinName: "   " })');
    saved = await page.save();
    assert.strictEqual(saved.name, 'Mine.osk');
    assert.strictEqual(saved.ini.values(saved.ini.sections()[0].slice(1)).name, 'Mine');

    // Switching noteskin or key mode resets custom name
    page.run('setFromEtterna({ skinName: "Keep?" })');
    await page.set({ name: 'Other' });
    assert.strictEqual(page.run('FE.skinName'), null);
    assert.strictEqual(page.$('inEtFromName').value, 'Other');
    page.run('setFromEtterna({ skinName: "Keep?" })');
    await page.set({ keys: 7 });
    assert.strictEqual(page.run('FE.skinName'), null);
    assert.strictEqual(page.$('inEtFromName').value, 'Seven');
});

test('installOsk sends matching files to api.install_osu_skin and shows persistent errors in #barNote', async () => {
    const page = await open();
    // Without Skins folder or install API, keeps single save button
    assert.match(page.$('barActions').innerHTML, /Save osu! skin/);
    assert.doesNotMatch(page.$('barActions').innerHTML, /Install to osu!/);

    const installed = [];
    let refreshed = 0;
    let failWith = null;
    page.run('hooks => { LIB.state = "list"; globalThis.pywebview.api.skins_info = async () => { hooks.refresh(); return { found: true, folder: "C:\\\\osu!\\\\Skins", current: null, skins: [] }; }; globalThis.pywebview.api.install_osu_skin = async (name, files) => hooks.install(name, files); update(); }')({
        refresh: () => { refreshed++; },
        install: (name, files) => {
            if (failWith) throw new Error(failWith);
            installed.push({ name, files });
            return { folder: `C:\\osu!\\Skins\\${name}`, name };
        }
    });
    assert.match(page.$('barActions').innerHTML, /Save as \.osk/);
    assert.match(page.$('barActions').innerHTML, /Install to osu!/);
    assert.match(page.$('barText').innerHTML, /Ctrl\+Alt\+Shift\+S/);

    page.run('setFromEtterna({ skinName: "Mine Installed" })');
    const { zip } = await page.save();
    await page.run('installOsk')();
    assert.strictEqual(installed.length, 1);
    assert.strictEqual(installed[0].name, 'Mine Installed');
    assert.strictEqual(refreshed, 1);
    assert.deepStrictEqual(plain(installed[0].files.map(f => f.path)), Object.keys(zip));
    for (const f of installed[0].files) {
        assert.deepStrictEqual([...Buffer.from(f.data_b64, 'base64')], [...zip[f.path]], f.path);
    }
    assert.strictEqual(page.$('barNote').textContent, '');

    // installOsk failure persists in #barNote until the user changes something
    failWith = 'A skin with that name already exists.';
    await page.run('installOsk')();
    assert.strictEqual(page.$('barNote').className, 'err');
    assert.match(page.$('barNote').innerHTML, /Could not install the skin: A skin with that name already exists\./);
    page.run('setFromEtterna({ skinName: "Mine New" })');
    assert.strictEqual(page.$('barNote').innerHTML, '');

    // saveOsk failure also persists in #barNote
    page.run('downloadBlob = async () => { throw new Error("Disk full"); }');
    await page.run('saveOsk')();
    assert.strictEqual(page.$('barNote').className, 'err');
    assert.match(page.$('barNote').innerHTML, /Could not save the skin: Disk full/);
    page.run('setFromEtterna({ judge: false })');
    assert.strictEqual(page.$('barNote').innerHTML, '');
});

test('profile selector shows only for 2+ profiles and switching profile resets choices and rebuilds', async () => {
    const one = await open({ info: { current: 'p1', profiles: [{ id: 'p1', name: 'Main' }] } });
    assert.ok(one.$('etFromProfileRow').classList.contains('hidden'));

    const page = await open({
        info: {
            current: 'p1',
            profiles: [{ id: 'p1', name: 'Main' }, { id: 'p2', name: 'Alt' }]
        }
    });
    assert.ok(!page.$('etFromProfileRow').classList.contains('hidden'));
    assert.match(page.$('selEtFromProfile').innerHTML, /<option value="p1">Main \(current\)<\/option>/);
    assert.match(page.$('selEtFromProfile').innerHTML, /<option value="p2">Alt<\/option>/);
    assert.strictEqual(page.$('selEtFromProfile').value, 'p1');

    // Pick custom noteskin, colour and export name on p1
    await page.set({ name: 'Other', colour: 1 });
    page.run('setFromEtterna({ skinName: "Custom" })');
    const oldId = page.run('FE.id');

    // Switching profile resets picked noteskin, colour and custom name, and triggers a rebuild
    page.run('S.et.info.values[4].NoteSkin = "Mine"; setFromEtterna({ profile: "p2" });');
    await page.settle();
    assert.strictEqual(page.run('FE.profile'), 'p2');
    assert.strictEqual(page.$('selEtFromProfile').value, 'p2');
    assert.deepStrictEqual(plain(page.run('FE.picked')), {});
    assert.strictEqual(page.run('FE.colour'), 0);
    assert.strictEqual(page.run('FE.skinName'), null);
    assert.strictEqual(page.$('selEtSkin').value, 'Mine');
    assert.ok(page.run('FE.id') > oldId, 'switching profile should rebuild');
});
