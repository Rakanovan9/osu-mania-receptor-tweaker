// The "osu! → Etterna" screen with a stubbed desktop app: what its switches send, and what its save bar says.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeImage, fakeSkin, openFakeSkin } = require('./load.js');

const CFG = {
    ManiaSpeed: '30', Width: '1600', Height: '900', WidthFullscreen: '640', HeightFullscreen: '480', Fullscreen: '0',
    ManiaLayouts4K: 'Z C OemComma OemQuestion'
};
const NOW = {
    keyCount: 4, DisplayWidth: 1024, DisplayHeight: 768, ReceptorSize: 120, ComboLabel: true, NoteFieldX: 0, NoteFieldY: 0, NoteFieldSpacing: 0,
    JudgmentX: 0, JudgmentY: -40, ComboX: 30, ComboY: -12, ComboZoom: 0.6, Reverse: true, Keys: ['z', 'x', 'comma', 'period']
};
const INFO = { found: true, running: false, theme: true, can_undo: false, values: { 4: NOW } };
const FILES = ['NoteSkin', 'ReceptorSize', 'ComboLabel', 'NoteFieldX', 'NoteFieldY', 'NoteFieldSpacing', 'JudgmentX', 'JudgmentY',
    'ComboX', 'ComboY', 'CMod', 'Reverse', 'DisplayWidth', 'DisplayHeight', 'Judgment', 'keyCount'];

const tick = () => new Promise(setImmediate);
async function until(run, code) {
    for (let i = 0; i < 200 && !run(code); i++) await tick();
    assert.ok(run(code), code);
}

// A page on the Etterna tab with a 4K skin open. ini: more lines of [Mania]; images: more files of the skin
async function open({ info = {}, cfg = {}, ini = '', images = {}, api = {} } = {}) {
    const run = loadPage();
    const img = await fakeImage(112, 112, 2, 2, 110, 110);
    const skin = fakeSkin({
        'skin.ini': '[Mania]\nKeys: 4\nColumnWidth: 70,70,70,70\nHitPosition: 432\n' + ini,
        ...Object.fromEntries(['mania-note1', 'mania-note2', 'mania-hit300', 'mania-hit0'].map(n => [`${n}.png`, img])),
        ...images
    });
    const sent = { install: [], undo: 0, zip: [], asked: [], to: [] };
    const state = { ...INFO, ...info };
    run('(api) => { window.pywebview = { api }; }')({
        etterna_info: async p => { sent.asked.push(p); return { ...state }; },
        osu_settings: async () => ({ ...CFG, ...cfg }),
        etterna_install: async (files, settings, ...to) => { sent.install.push({ files, settings }); sent.to.push(to); state.can_undo = true; return true; },
        etterna_undo: async () => { sent.undo++; state.can_undo = false; return { restored: ['CMod', 'NoteFieldX', 'NoteFieldY'], left: ['ReceptorSize'] }; },
        ...api
    });
    run('(zip) => { globalThis.etternaZip = zip; globalThis.downloadBlob = async () => true; }')(async r => { sent.zip.push(r.files.map(f => f.path)); return {}; });
    await openFakeSkin(run, skin, 4);
    run("setMode('etterna')");
    await until(run, 'S.et.built && S.et.info');
    const set = async code => { run(code); run('update()'); await until(run, 'S.et.built'); };
    const bar = () => run("$('barText').innerHTML");
    const buttons = () => run("$('barActions').innerHTML");
    const install = async () => { await run('setUpEtterna()'); return sent.install.at(-1); };
    return { run, sent, state, set, bar, buttons, install, hint: row => run(`$('hintEt-${row}').textContent`), disabled: row => run(`$('chkEt-${row}').disabled`) };
}

const paths = call => Array.from(call.files, f => f.path);

test('every switch but Keys is on, and sends its own settings and files', async () => {
    const page = await open();
    assert.equal(page.hint('speed'), 'Speed 30 becomes C903, downscroll');
    assert.equal(page.hint('screen'), '1024×768 becomes 1600×900');
    assert.equal(page.hint('keys'), 'Z X , . becomes Z C , /');
    assert.match(page.bar(), /Set up Etterna like “Test skin” for 4K<\/b><span>Close Etterna first/);
    let call = await page.install();
    assert.deepEqual(Object.keys(call.settings).sort(), [...FILES, 'ComboZoom'].filter(n => n !== 'ComboZoom').sort());
    assert.equal(call.settings.CMod, 903);
    assert.equal(call.settings.NoteSkin, 'Test_skin');
    assert.equal(call.settings.Judgment, 'Assets/Judgments/Test_skin 1x6 (Doubleres).png');
    assert.ok(paths(call).includes('NoteSkins/dance/Test_skin/NoteSkin.lua') && paths(call).includes(call.settings.Judgment));

    await page.set('S.et.on.keys = true');
    call = await page.install();
    assert.deepEqual([...call.settings.Keys], ['z', 'c', 'comma', '/']);

    await page.set("Object.assign(S.et.on, { notes: false, pos: false, speed: false, screen: false, keys: false }); S.skin.etName = 'mine'");
    call = await page.install();
    assert.deepEqual(Object.keys(call.settings).sort(), ['Judgment', 'keyCount']);
    assert.deepEqual(paths(call), ['Assets/Judgments/mine 1x6 (Doubleres).png']);

    await page.set('S.et.on.judge = false');
    assert.equal(page.buttons().match(/ disabled/g).length, 2, 'nothing on: nothing to press');
    await page.set('S.et.on.speed = true');
    call = await page.install();
    assert.deepEqual(Object.keys(call.settings).sort(), ['CMod', 'Reverse', 'keyCount']);
    assert.equal(call.files.length, 0);
});

test('the speed and the lanes fit what Etterna keeps', async () => {
    const page = await open();
    await page.set('S.et.on.pos = false');
    let call = await page.install();
    assert.equal(call.settings.CMod, Math.round(35 * 30 * 60 / (64 * 1.2)), 'for its own receptor size');
    assert.equal(call.settings.ReceptorSize, undefined);

    await page.set('S.et.on.pos = true');
    const wide = (await page.install()).settings.NoteFieldX;
    await page.set('S.et.on.screen = false');
    call = await page.install();
    assert.equal(call.settings.DisplayWidth, undefined);
    // 4:3 instead of 16:9: the centre is (854 - 640) / 2 units nearer
    assert.ok(Math.abs(call.settings.NoteFieldX - wide - (240 * 16 / 9 - 320)) < 0.02);
});

test('a row that cannot work is off and says why', async () => {
    const page = await open({ info: { theme: false }, cfg: { ManiaSpeed: '', Width: '', ManiaLayouts4K: 'Z C' } });
    assert.deepEqual(['pos', 'speed', 'screen', 'keys'].map(page.disabled), [true, true, true, true]);
    assert.equal(page.hint('pos'), 'Needs Etterna’s Rebirth theme, opened once');
    assert.equal(page.hint('speed'), 'osu!’s scroll speed is not known');
    assert.equal(page.hint('keys'), 'osu!’s 4K keys are not known');
    const call = await page.install();
    assert.deepEqual(Object.keys(call.settings).sort(), ['Judgment', 'NoteSkin', 'keyCount']);

    const fullscreen = await open({ cfg: { Fullscreen: '1' } });
    assert.equal(fullscreen.hint('screen'), '1024×768 becomes 640×480');
});

test('a blank judgement is taken as blank; a skin without any leaves Etterna\'s alone', async () => {
    const blank = await fakeImage(8, 8, 0, 0, 0, 0);
    const page = await open({ images: { 'mania-hit300.png': blank, 'mania-hit0.png': blank } });
    assert.equal(page.disabled('judge'), false);
    const run = loadPage();
    const img = await fakeImage(112, 112, 2, 2, 110, 110);
    await openFakeSkin(run, fakeSkin({ 'skin.ini': '[Mania]\nKeys: 4\n', 'mania-note1.png': img, 'mania-note2.png': img }), 4);
    run("setMode('etterna')");
    await until(run, 'S.et.built');
    assert.equal(run("$('hintEt-judge').textContent"), 'No judgement images in this skin');
});

test('while Etterna is open, only the ZIP can be saved', async () => {
    const page = await open({ info: { running: true } });
    assert.match(page.bar(), /Etterna is open\. Close it first\./);
    assert.match(page.buttons(), /<button class="btn" onclick="saveNoteskin\(\)">Save as ZIP/);
    assert.match(page.buttons(), /class="btn primary" disabled onclick="askProfile\(\)"/);
});

test('without Etterna the ZIP is the main button and holds the files of the rows that are on', async () => {
    const page = await open({ info: { found: false, theme: false, values: {} } });
    assert.match(page.bar(), /Extract the ZIP into Etterna’s main folder/);
    assert.equal(page.buttons(), '<button class="btn primary" onclick="saveNoteskin()">Save as ZIP</button>');
    assert.equal(page.disabled('speed'), true);
    await page.run('saveNoteskin()');
    assert.ok(page.sent.zip[0].length > 5);
    await page.set('S.et.on.notes = false');
    await page.run('saveNoteskin()');
    assert.deepEqual([...page.sent.zip[1]], ['Assets/Judgments/Test_skin 1x6 (Doubleres).png']);
});

test('a setup locks the page, offers to undo, and the undo says what came back', async () => {
    const page = await open();
    const first = page.run('setUpEtterna()'), second = page.run('setUpEtterna()');
    await Promise.all([first, second]);
    assert.equal(page.sent.install.length, 1);
    assert.equal(page.run('S.skin.busy'), false);
    assert.equal(page.bar(), '<b>Etterna is set up like “Test skin”</b><span>Open Etterna and play a 4K song.</span>');
    assert.match(page.buttons(), /onclick="undoEtterna\(\)">Put the old settings back/);

    await page.run('undoEtterna()');
    assert.equal(page.bar(), '<b>The old settings are back</b><span>Restored: scroll speed, lane position. Changed since, so left as they are: note size.</span>');
    page.run('clearEtternaResult()');
    assert.match(page.bar(), /Set up Etterna like/);
});

test('an undo from an earlier visit is offered in the panel', async () => {
    const page = await open({ info: { can_undo: true } });
    assert.equal(page.run("$('btnEtUndo').classList.contains('hidden')"), false);
    await page.run('undoEtterna()');
    assert.equal(page.sent.undo, 1);
    assert.equal(page.run("$('btnEtUndo').classList.contains('hidden')"), true);
});

test('what Python refuses is shown in the bar', async () => {
    const page = await open({ api: { etterna_install: async () => { throw new Error('there are several Etterna profiles'); } } });
    await page.run('setUpEtterna()');
    assert.equal(page.run("$('barNote').innerHTML"), 'Could not set up Etterna: there are several Etterna profiles');
    assert.equal(page.run("$('barNote').className"), 'err');
    assert.match(page.buttons(), /Set up Etterna</);
});

test('an UpsideDown skin sends upscroll; with that row off Etterna\'s own direction is built', async () => {
    const page = await open({ ini: 'UpsideDown: 1\n' });
    assert.match(page.hint('speed'), /, upscroll$/);
    let call = await page.install();
    assert.equal(call.settings.Reverse, false);
    assert.equal(page.run('S.et.key'), '[4,true,false,false]');

    await page.set('S.et.on.speed = false');
    assert.equal(page.run('S.et.key'), '[4,false,false,false]');
    call = await page.install();
    assert.equal(call.settings.Reverse, undefined);
    assert.equal(call.settings.NoteFieldY, page.run(
        'toEtternaSettings({ ini: S.skin.ini.values(S.skin.ini.mania(4)), noteHeight: S.et.osu.lanes[0].noteH * 70 }, 4).values.NoteFieldY'));
});

test('an older read of Etterna never replaces a newer one or a folder chosen meanwhile', async () => {
    const waiting = [];
    const page = await open({ api: { choose_etterna_folder: async () => ({ ...INFO, folder: 'B' }) } });
    page.run('(cfg) => { window.pywebview.api.osu_settings = cfg; }')(() => new Promise(done => waiting.push(done)));
    const slow = page.run('readEtterna()');
    await page.run('chooseEtterna()');
    waiting.forEach(done => done({}));
    await slow;
    assert.equal(page.run('S.et.info.folder'), 'B');
    assert.equal(page.run('S.et.cfg.ManiaSpeed'), '30');
});

test('undo works on both sides and without a skin; a failed read still offers to choose the folder', async () => {
    const page = await open({ info: { can_undo: true, noteskins: { dance: [], kb7: [] } } });
    const link = () => !page.run("$('btnEtUndo').classList.contains('hidden')");
    assert.ok(link());
    page.run("S.skin = null; setWay('from')");
    assert.ok(link());
    await page.run('undoEtterna()');
    assert.equal(page.sent.undo, 1);
    assert.ok(!link());

    const broken = await open();
    broken.run('(fail) => { S.et.info = null; window.pywebview.api.etterna_info = fail; }')(async () => { throw new Error('no'); });
    await broken.run('readEtterna()');
    assert.equal(broken.run("$('etNone').classList.contains('hidden')"), false);
});

test('it says when a noteskin is replaced, when 7K changes too, and why a setup is not possible', async () => {
    const page = await open({ info: { noteskins: { dance: ['test_skin'], kb7: [] } } });
    assert.equal(page.hint('notes'), 'Replaces the noteskin “Test_skin”');
    assert.match(page.run("$('etNotes').innerHTML"), /one note size for all key modes: 7K changes too/);
    const none = await open({ info: { theme: false, problem: 'there are several Etterna profiles' } });
    assert.match(none.bar(), /There are several Etterna profiles\./);
    assert.match(none.buttons(), /btn primary" disabled/);
    assert.equal(none.hint('pos'), 'There are several Etterna profiles');
});

test('the preview draws a lane cover on both sides, scales Etterna\'s with lane size, and updates the note text', async () => {
    const record = page => {
        const calls = [];
        page.run('(calls) => { const cv = $("cvEtterna"); cv.getContext = () => { let depth = 0; const own = { save() { depth++; calls.push({ op: "save", depth }); }, restore() { calls.push({ op: "restore", depth }); depth--; }, clip() { calls.push({ op: "clip", depth }); }, moveTo() { calls.push({ op: "hit", depth }); }, drawImage(img, x, y, w, h) { calls.push({ op: "img", depth, img, x, y, w, h }); } }; return new Proxy(own, { get: (t, k) => t[k] ?? (() => ({ addColorStop() {} })), set: () => true }); }; }')(calls);
        return calls;
    };

    const page = await open();
    const calls = record(page);
    const noteText = () => page.run("$('etNotes').innerHTML");

    // Without cover (missing or null): nothing throws and the note text keeps "stage images"
    page.run('delete S.et.result.cover; delete S.et.osu.cover; update();');
    const missing = calls.filter(c => c.op === 'img').length;
    assert.match(noteText(), /Hit lighting, stage images and sounds are not carried over\./);

    calls.length = 0;
    page.run('S.et.result.cover = null; S.et.osu.cover = null; update();');
    assert.equal(calls.filter(c => c.op === 'img').length, missing);
    assert.match(noteText(), /Hit lighting, stage images and sounds are not carried over\./);

    // Put distinct fake covers on both sides (osu! and Etterna share result when not upscroll/swapped, so make separate refs)
    calls.length = 0;
    page.run(`
        S.et.osu = { ...S.et.result, cover: { canvas: { id: 'osu-cover', width: 200, height: 100 }, w: 200, h: 100 } };
        S.et.result = { ...S.et.result, cover: { canvas: { id: 'et-cover', width: 200, height: 100 }, w: 200, h: 100 } };
        update();
    `);
    assert.match(noteText(), /Hit lighting, other stage images and sounds are not carried over\./);

    const osuIdx = calls.findIndex(c => c.op === 'img' && c.img.id === 'osu-cover');
    const etIdx = calls.findIndex(c => c.op === 'img' && c.img.id === 'et-cover');
    assert.ok(osuIdx >= 0 && etIdx >= 0, 'both covers are drawn');
    const osuCall = calls[osuIdx], etCall = calls[etIdx];
    assert.equal(osuCall.depth, 1, 'osu! cover is inside the field clip');
    assert.equal(etCall.depth, 1, 'Etterna cover is inside the field clip');
    // Drawn after notes/receptors and before the hit line (osu!) / restore (Etterna)
    const osuRestore = calls.findIndex((c, i) => i > osuIdx && c.op === 'restore' && c.depth === 1);
    const osuHit = calls.findIndex((c, i) => i > osuIdx && c.op === 'hit' && c.depth === 1);
    assert.ok(osuHit > osuIdx && osuRestore > osuHit, 'osu! cover is before hit line and restore');
    const etRestore = calls.findIndex((c, i) => i > etIdx && c.op === 'restore' && c.depth === 1);
    assert.equal(calls.slice(etIdx + 1, etRestore).filter(c => c.op === 'img').length, 0, 'Etterna cover is last inside clip');
    // Equal sizes and positions: same size, same bottom edge
    assert.ok(Math.abs(osuCall.w / osuCall.h - 2) < 1e-6, 'not stretched');
    assert.ok(Math.abs(osuCall.w - etCall.w) < 1e-6);
    assert.ok(Math.abs((osuCall.y + osuCall.h) - (etCall.y + etCall.h)) < 1e-6);

    // Notes off: osu! side still shows its cover, Etterna side does not
    calls.length = 0;
    await page.set('S.et.on.notes = false');
    assert.ok(calls.some(c => c.op === 'img' && c.img.id === 'osu-cover'));
    assert.ok(!calls.some(c => c.op === 'img' && c.img.id === 'et-cover'));

    // Position off (Etterna keeps NOW.ReceptorSize = 120): Etterna cover scales by eff / values around receptor center
    calls.length = 0;
    await page.set('S.et.on.notes = true; S.et.on.pos = false');
    const scaled = calls.find(c => c.op === 'img' && c.img.id === 'et-cover');
    const base = calls.find(c => c.op === 'img' && c.img.id === 'osu-cover');
    const s = page.run('etPlan().eff.ReceptorSize / etPlan().values.ReceptorSize');
    assert.notEqual(s, 1);
    assert.ok(Math.abs(scaled.w / base.w - s) < 1e-6);
    assert.ok(Math.abs(scaled.h / base.h - s) < 1e-6);

    // Upscroll with equal sizes and positions: both covers share the same bottom edge
    const up = await open({ ini: 'UpsideDown: 1\n' });
    const upCalls = record(up);
    up.run(`
        S.et.osu = { ...S.et.osu, cover: { canvas: { id: 'osu-cover', width: 200, height: 100 }, w: 200, h: 100 } };
        S.et.result = { ...S.et.result, cover: { canvas: { id: 'et-cover', width: 200, height: 100 }, w: 200, h: 100 } };
        update();
    `);
    const upOsu = upCalls.find(c => c.op === 'img' && c.img.id === 'osu-cover');
    const upEt = upCalls.find(c => c.op === 'img' && c.img.id === 'et-cover');
    assert.ok(Math.abs((upOsu.y + upOsu.h) - (upEt.y + upEt.h)) < 1e-6);
});

test('the combo number follows the skin\'s digits, in the settings and the preview', async () => {
    // 60 px of art in a 100 px digit, ending 40 px below its middle: 37.5 and 25 units at 1x
    const page = await open({ ini: 'ComboPosition: 200\n', images: { 'score-0.png': await fakeImage(40, 100, 0, 30, 40, 90) } });
    const { ComboY } = (await page.install()).settings;
    assert.ok(Math.abs(ComboY - (200 - 240 + 25 + 0.5 + 18.75 / 7.385)) < 0.02, String(ComboY));
    const { combo, ink } = page.run('etSpots(etPlan().eff)');
    assert.ok(Math.abs(combo + ink / 2 - 225) < 0.1, `ends at ${combo + ink / 2}`);
});

test('a lane cover and Etterna\'s own lane spacing: a note, and the preview shows it off-center', async () => {
    const page = await open({ ini: 'ColumnSpacing: 7\n', images: { 'mania-stage-bottom.png': await fakeImage(300, 480, 0, 0, 300, 100) } });
    const note = () => /lane cover sits off-center/.test(page.run("$('etNotes').innerHTML"));
    const gap = () => page.run('(p => etCoverGap(p.values, p.eff))(etPlan())');
    assert.deepEqual([note(), gap()], [false, 0]);
    await page.set('S.et.on.pos = false');
    assert.ok(note() && gap() < -6);
});

test('the profile popup: which one to override, or a new one with its name ready', async () => {
    const stats = { plays: 1, arrows: 1234, seconds: 3725, rating: 21.504, avatar: 'Assets/Avatars/a.png', noteskin: 'arrows' };
    const profiles = [{ id: '00000000', name: 'Me', ...stats }];
    const values = { 4: { ...NOW, ScreenZoom: 1 } };
    const page = await open({ info: { screen: [1920, 1080], values, profiles, current: '00000000' }, api: {
        etterna_read: async () => null,
        etterna_install: async (files, settings, ...to) => {
            page.sent.to.push(to);
            if (!to[1]) return to[0];
            profiles.push({ id: '00000001', name: to[1], ...stats });
            return '00000001';
        }
    } });
    const ask = () => {
        page.run('askProfile()');
        const list = [...page.run("$('ppList').innerHTML").matchAll(/value="([^"]*)"( checked)?>.*?<b>(.*?)<\/b>/g)];
        return [list.map(m => (m[2] ? '*' : '') + m[1] + ': ' + m[3]), page.run("$('ppName').value")];
    };
    const setUp = async (profile, name = '') => {
        page.run('(profile, newName) => { Object.assign(S.et, { profile, newName }); }')(profile, name);
        await page.run('setUpEtterna()');
        return page.sent.to.at(-1);
    };
    assert.match(page.buttons(), /onclick="askProfile\(\)"/);
    assert.deepEqual(ask(), [['*00000000: Me (current)'], 'Test skin']);
    assert.match(page.run("$('ppList').innerHTML"), /1 play<br>1234 arrows smashed<br>01:02:05 playtime.*rating: 21\.50<br>Noteskin: arrows/);
    assert.deepEqual(await setUp('00000000'), [null, null]);

    await page.set("S.et.small = '1280×720'");
    assert.deepEqual(ask(), [['*00000000: Me (current)'], 'Test skin 1280x720']);
    assert.deepEqual(await setUp('new', 'Test skin 1280x720'), [null, 'Test skin 1280x720']);
    assert.match(page.bar(), /pick the profile “Test skin 1280x720” and play a 4K song/);
    assert.doesNotMatch(page.buttons(), /undoEtterna/, 'a new profile has nothing to put back');
    assert.equal(page.sent.asked.at(-1), '00000001', 'its own values are shown');
    assert.deepEqual(ask(), [['00000000: Me (current)', '*00000001: Test skin 1280x720'], 'Test skin 1280x720 2']);
    assert.deepEqual(await setUp('00000001'), ['00000001', null]);

    // Full size for the other profile: the noteskin is shared, so it keeps the borders the small one needs
    await page.set("S.et.small = ''");
    assert.deepEqual(await setUp('00000000'), [null, null]);
    assert.match(page.bar(), /pick the profile “Me”/);
    assert.equal(page.run('etZoom(etOn(etBlocked()))'), 1);
    assert.ok(page.run("S.et.result.files.some(f => (f.text || '').includes('LoadingScreen'))"));

    // A name that is taken is not made twice
    page.run("$('ppNew').checked = true; $('ppName').value = 'me'; sayProfile()");
    assert.match(page.run("$('ppHint').textContent"), /“Me” exists already/);
});

test('osu!\'s speed is followed while the app is open', async () => {
    const cfg = {};
    const page = await open({ info: { screen: [1920, 1080], values: { 4: { ...NOW, ScreenZoom: 1 } } }, cfg });
    await page.set("S.et.small = '1280×720'");
    cfg.ManiaSpeed = '24';
    await page.run('watchOsu()');
    assert.match(page.run("$('slowText').innerHTML"), /24 → <b>16<\/b>.*F3 8 times/);
    assert.match(page.hint('speed'), /^Speed 24 becomes/);
    cfg.ManiaSpeed = ''; // half-written file: the last known speed stays
    await page.run('watchOsu()');
    assert.match(page.hint('speed'), /^Speed 24 becomes/);
});

test('play smaller: the screen\'s own size, the theme\'s zoom and black borders, and back again', async () => {
    const values = { 4: { ...NOW, ScreenZoom: 1 } };
    const page = await open({ info: { screen: [1920, 1080], values } });
    const borders = call => call.files.some(f => f.path.endsWith('Over Receptor.lua') && atob(f.data_b64).includes('LoadingScreen'));
    const list = () => [...page.run("$('selEtSmall').innerHTML").matchAll(/value="([^"]*)"/g)].map(m => m[1]);
    assert.deepEqual(list(), ['', '1600×900', '1440×900', '1366×768', '1280×720', '1024×576']);
    assert.equal(page.run("$('slowText').innerHTML"), '');
    let call = await page.install();
    assert.deepEqual([call.settings.DisplayWidth, call.settings.DisplayHeight, call.settings.ScreenZoom, borders(call)], [1600, 900, 1, false]);
    const { NoteFieldX, CMod } = call.settings;

    await page.set("S.et.small = '1280×720'");
    assert.equal(page.hint('screen'), 'Looks like 1280×720 on your 1920×1080');
    assert.match(page.run("$('slowText').innerHTML"), /1280×720.*30 → <b>20<\/b>.*F3 10 times/);
    call = await page.install();
    assert.deepEqual([call.settings.DisplayWidth, call.settings.DisplayHeight, call.settings.ScreenZoom, borders(call)], [1920, 1080, 0.666667, true]);
    assert.deepEqual([call.settings.NoteFieldX, call.settings.CMod], [NoteFieldX, CMod], 'the zoom scales these too');
    await page.set("S.et.small = '1440×900'"); // a 16:10 look while osu! is at 16:9
    assert.ok(Math.abs((await page.install()).settings.NoteFieldX - NoteFieldX - 240 * (16 / 9 - 1.6)) < 0.02);
    await page.set("S.et.small = '1280×720'");

    // osu! at 16:10 now, but a 16:9 look: placed as osu! would at the look's size, not at its own
    const narrow = await open({ info: { screen: [1920, 1080], values }, cfg: { Width: '1440' } });
    assert.ok(Math.abs((await narrow.install()).settings.NoteFieldX - NoteFieldX - 240 * (16 / 9 - 1.6)) < 0.02);
    await narrow.set("S.et.small = '1440×900'");
    assert.ok(Math.abs((await narrow.install()).settings.NoteFieldX - NoteFieldX - 240 * (16 / 9 - 1.6)) < 0.02);
    await narrow.set("S.et.small = '1280×720'");
    assert.equal((await narrow.install()).settings.NoteFieldX, NoteFieldX);

    // Without the noteskin or its position there are no borders to rely on: the plain screen size again
    for (const row of ['notes', 'pos']) {
        await page.set(`S.et.on.${row} = false`);
        assert.equal(page.run("$('selEtSmall').disabled"), true);
        call = await page.install();
        assert.deepEqual([call.settings.DisplayWidth, call.settings.ScreenZoom], [1600, 1]);
        await page.set(`S.et.on.${row} = true`);
    }
    // Screen size left alone: Etterna stays small, so a new noteskin keeps its borders
    values[4].ScreenZoom = 0.666667;
    await page.set('S.et.on.screen = false');
    call = await page.install();
    assert.deepEqual([call.settings.ScreenZoom, borders(call)], [undefined, true]);

    // A theme without the setting, or an unknown screen: no choice
    for (const info of [{ screen: [1920, 1080] }, { values, screen: null }]) {
        const none = await open({ info });
        await none.set("S.et.small = '1280×720'");
        assert.ok(none.run("$('smallRow').classList.contains('hidden')"));
        assert.equal((await none.install()).settings.DisplayWidth, 1600);
    }
});

test('remembered normal osu! speed avoids double-lowering and keeps Etterna CMod', async () => {
    const cfg = {};
    const page = await open({ info: { screen: [1920, 1080], values: { 4: { ...NOW, ScreenZoom: 1 } } }, cfg });
    await page.set("S.et.small = '1280×720'");
    const fullCMod = (await page.install()).settings.CMod;
    assert.equal(fullCMod, 903);
    assert.equal(page.run('S.et.normalSpeed'), 30);

    // Lowering osu! to the suggested 20 for 720p must not suggest 20 → 13 and must keep CMod for 30
    cfg.ManiaSpeed = '20';
    await page.run('watchOsu()');
    assert.equal(page.run('S.et.normalSpeed'), 30);
    assert.match(page.run("$('hintEtSmall').textContent"), /already at speed 20.*normal 30.*still uses 30/);
    assert.match(page.run("$('slowText').innerHTML"), /already at speed <b>20<\/b>.*normal 30.*C903/);
    assert.doesNotMatch(page.run("$('slowText').innerHTML"), /20 → <b>13<\/b>/);
    assert.equal((await page.install()).settings.CMod, 903);

    // Opening while osu! is already at 20, then setting normal speed via #inNormalSpeed
    const low = await open({ info: { screen: [1920, 1080], values: { 4: { ...NOW, ScreenZoom: 1 } } }, cfg: { ManiaSpeed: '20' } });
    await low.set("S.et.small = '1280×720'");
    assert.match(low.run("$('slowText').innerHTML"), /20 → <b>13<\/b>/);
    assert.equal((await low.install()).settings.CMod, 602);
    low.run("$('inNormalSpeed').value = '30'; setNormalSpeed($('inNormalSpeed').value);");
    assert.equal(low.run('S.et.normalSpeed'), 30);
    assert.equal(low.run("$('inNormalSpeed').value"), 30);
    assert.equal(low.run("JSON.parse(localStorage.getItem('settings')).normalSpeed"), 30);
    assert.match(low.run("$('hintEtSmall').textContent"), /already at speed 20.*normal 30/);
    assert.match(low.run("$('slowText').innerHTML"), /C903/);
    assert.equal((await low.install()).settings.CMod, 903);
});

test('a save error in saveNoteskin stays in #barNote', async () => {
    const page = await open();
    page.run('globalThis.downloadBlob = async () => { throw new Error("disk full"); }');
    await page.run('saveNoteskin()');
    assert.equal(page.run("$('barNote').className"), 'err');
    assert.equal(page.run("$('barNote').innerHTML"), 'Could not save the noteskin: disk full');
});

test('Play smaller can create a shrunk copy of the open osu! skin', async () => {
    const page = await open({ info: { screen: [1920, 1080], values: { 4: { ...NOW, ScreenZoom: 1 } } } });
    const cloned = [];
    page.run('fn => { S.skin.fs.clone = fn; }')(async (name, overrides) => {
        cloned.push({ name, overrides });
        return { name, folder: `C:\\osu!\\Skins\\${name}` };
    });
    await page.set("S.et.small = '1280×720'");
    assert.ok(!page.run("$('smallOsuRow').classList.contains('hidden')"));
    assert.equal(page.run("$('btnSmallOsu').textContent"), 'Make 1280×720 osu! skin');

    page.run('openSmallOsuDialog()');
    assert.ok(page.run("$('smallOsuDialog').open"));
    assert.equal(page.run("$('inSmallOsuName').value"), 'Test skin (1280x720)');

    await page.run('createSmallOsuSkin()');
    assert.equal(cloned.length, 1);
    assert.equal(cloned[0].name, 'Test skin (1280x720)');
    const paths = new Set(cloned[0].overrides.map(o => o.path));
    assert.ok(paths.has('skin.ini'));
    assert.ok(paths.has('mania-stage-bottom-4k-small.png'));
    assert.ok(paths.has('mania-stage-bottom-4k-small@2x.png'));
    assert.ok(!page.run("$('smallOsuDialog').open"));

    // Duplicate/error stays inside the dialog without closing it
    page.run('fn => { S.skin.fs.clone = fn; }')(async () => { throw new Error('already exists'); });
    page.run('openSmallOsuDialog()');
    await page.run('createSmallOsuSkin()');
    assert.ok(page.run("$('smallOsuDialog').open"));
    assert.match(page.run("$('smallOsuErr').textContent"), /already exists/);
});
