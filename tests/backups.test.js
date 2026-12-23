// The backups dialog, restoring, and noticing files changed outside the app.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, fakeImage } = require('./load.js');

const INI = '[General]\r\nName: Test\r\n\r\n[Mania]\r\nKeys: 1\r\nColumnWidth: 70\r\nHitPosition: 432\r\nKeyImage0: k\r\nKeyImage0D: sub\\kd\r\n';

// A File System Access folder held in memory, for the page's real handleFS. A path ending in "/" is an empty folder.
function folder(files) {
    let clock = 1000;
    const store = new Map();
    const put = (rel, data) => store.set(rel, { bytes: new Uint8Array(typeof data === 'string' ? new TextEncoder().encode(data) : data), time: ++clock });
    Object.entries(files).forEach(([rel, data]) => put(rel, data));
    const file = rel => ({
        kind: 'file',
        async getFile() {
            const f = store.get(rel);
            return { lastModified: f.time, arrayBuffer: async () => f.bytes.slice().buffer };
        },
        async createWritable() {
            let data;
            return { write: async b => { root.failOn?.(rel); data = b; }, close: async () => put(rel, data) };
        }
    });
    const dir = at => ({
        kind: 'directory',
        name: at.split('/').at(-2) || 'Test skin',
        async *entries() {
            const seen = new Set();
            for (const rel of [...store.keys()]) {
                if (!rel.startsWith(at)) continue;
                const [name, ...rest] = rel.slice(at.length).split('/');
                if (!name || seen.has(name)) continue;
                seen.add(name);
                yield [name, rest.length ? dir(`${at}${name}/`) : file(rel)];
            }
        },
        getDirectoryHandle: async name => dir(`${at}${name}/`),
        getFileHandle: async name => file(at + name)
    });
    const root = Object.assign(dir(''), {
        store, put,
        // Every file outside the backups, to compare byte for byte
        skin: () => Object.fromEntries([...store].filter(([rel]) => !rel.startsWith('_receptor')).map(([rel, f]) => [rel, Buffer.from(f.bytes).toString('hex')]))
    });
    return root;
}

async function setup(extra = {}) {
    const img = await fakeImage(112, 189, 2, 2, 110, 110);
    const root = folder({ 'skin.ini': INI, 'k.png': img, 'sub/kd.png': img, ...extra });
    const run = loadPage();
    run('Date.now = () => globalThis.now || 0');
    run('setMode')('convert');
    await run('showSkin')(run('handleFS')(root));
    const tweak = async (ncw, nhp) => {
        run(`Object.assign(S.data.convert, { ncw: ${ncw}, nhp: ${nhp}, ncwTyped: true }); update()`);
        await run('convertSkin')();
        ok(run);
    };
    return { root, run, tweak };
}
const ok = run => assert.equal(run('S.skin.msg.level'), 'ok', run('S.skin.msg.text'));
const html = (run, id) => run(`$('${id}').innerHTML`);
const stale = async run => { await run('checkDisk')(); return run('S.skin.stale'); };

// Opens the dialog and confirms row i
async function restore(run, i) {
    await run('openBackups')();
    run(`now = 0; askRestore(${i}); now = 600`);
    await run('restoreBackup()');
}

test('backups are listed newest first, with their files, and times are found without regard to case', async () => {
    const run = loadPage();
    const day = '_receptor backup/2026-12-22 21-35-10';
    const root = folder({
        [`${day}/skin.ini`]: 'a', [`${day} (2)/skin.ini`]: 'b', [`${day} (10)/sub/K.png`]: 'c', [`${day} (10)/skin.ini`]: 'c',
        '_receptor backup/2026-12-23 08-00-00/k.png': 'd', '_receptor backup/2026-12-24 08-00-00/': '',
        '_receptor backup/my own copy/k.png': 'e', '_receptor backup/loose.txt': 'f', 'Sub/K2.png': 'g'
    });
    const fs = run('handleFS')(root);
    assert.deepEqual(JSON.parse(JSON.stringify(await fs.backups())), [
        { dir: '_receptor backup/2026-12-23 08-00-00', files: ['k.png'] },
        { dir: `${day} (10)`, files: ['sub/K.png', 'skin.ini'] },
        { dir: `${day} (2)`, files: ['skin.ini'] },
        { dir: day, files: ['skin.ini'] }
    ]);
    const times = await fs.times(['sub/k2.png', 'sub/no.png', 'no/k.png', '../k.png']);
    assert.equal(typeof times['sub/k2.png'], 'number');
    assert.deepEqual([times['sub/no.png'], times['no/k.png'], times['../k.png']], [null, null, null]);
});

test('save, restore an older backup, undo: every byte comes back', async () => {
    const { root, run, tweak } = await setup();
    const original = root.skin();
    await tweak(80, 400);
    await tweak(60, 450);
    const latest = root.skin();
    assert.notDeepEqual(latest, original);

    await restore(run, 1); // the older of the two
    ok(run);
    assert.equal(run('$("backups").open'), false);
    assert.match(run('S.skin.msg.title'), /^Restored 3 files from \d+ \w{3} \d{4}, \d\d:\d\d/);
    assert.match(html(run, 'barActions'), /undoSave\(\)/);
    assert.deepEqual(root.skin(), original);

    await run('undoSave')();
    ok(run);
    assert.deepEqual(root.skin(), latest);
    assert.equal(await stale(run), false);
});

test('a restore that fails half way can be undone', async () => {
    const { root, run, tweak } = await setup();
    const original = root.skin();
    await tweak(80, 400);
    const tweaked = root.skin();
    root.failOn = rel => { if (rel === 'skin.ini') throw new Error('disk full'); };
    await restore(run, 0);
    assert.equal(run('S.skin.msg.level'), 'err');
    assert.notDeepEqual(root.skin(), tweaked);
    assert.notDeepEqual(root.skin(), original);
    assert.equal(await stale(run), false, 'its own half-written files');
    delete root.failOn;

    await run('undoSave')();
    ok(run);
    assert.deepEqual(root.skin(), tweaked);
});

test('a restore with a missing backup file changes nothing', async () => {
    const { root, run, tweak } = await setup();
    await tweak(80, 400);
    await run('openBackups')();
    const gone = [...root.store.keys()].find(rel => rel.startsWith('_receptor') && rel.endsWith('kd.png'));
    root.store.delete(gone);
    const before = [...root.store.keys()], skin = root.skin();
    run('now = 0; askRestore(0); now = 599');
    await run('restoreBackup()');
    assert.equal(run('$("backups").open'), true, 'a double press does not confirm');
    run('now = 600');
    await run('restoreBackup()');
    assert.match(run('S.skin.msg.text'), /backup of sub\/kd\.png is missing/);
    assert.deepEqual([...root.store.keys()], before);
    assert.deepEqual(root.skin(), skin);
});

test('a restore brings back a deleted file, and undoing it names the file it leaves', async () => {
    const { root, run, tweak } = await setup();
    const original = root.skin();
    await tweak(80, 400);
    root.store.delete('k.png');
    await restore(run, 0);
    ok(run);
    assert.deepEqual(root.skin(), original);
    await run('undoSave')();
    ok(run);
    assert.match(run('S.skin.msg.sub'), /left in place.*k\.png/);
});

test('the page\'s own saves never read as changes on disk, outside changes do', async () => {
    for (const change of [
        root => root.put('k.png', 'new'),
        root => root.put('sub/kd@2x.png', 'new'), // a pressed image that was not there
        root => root.store.delete('sub/kd.png'),
        root => root.put('skin.ini', INI)
    ]) {
        const { root, run, tweak } = await setup();
        assert.equal(await stale(run), false);
        await tweak(80, 400);
        assert.equal(await stale(run), false);
        await run('centerSkin')();
        await run('undoSave')();
        assert.equal(await stale(run), false);
        root.put('unrelated.png', 'new');
        assert.equal(await stale(run), false);

        run('Object.assign(S.data.convert, { ncw: 90, nhp: 420, ncwTyped: true }); update()');
        await run('askSkin')('convert');
        change(root);
        run('document.on.visibilitychange()');
        await new Promise(done => setImmediate(done));
        assert.equal(await stale(run), true, String(change));
        assert.match(html(run, 'barText'), /The skin changed on disk/);
        assert.equal(html(run, 'barActions'), '<button class="btn primary" onclick="reloadSkin()">Reload skin</button>');
        assert.equal(html(run, 'confirm'), '');
        assert.equal(run('S.skin.pending'), null);

        await run('reloadSkin')();
        assert.equal(await stale(run), false);
        assert.match(html(run, 'barActions'), /askSkin/);
        assert.deepEqual(JSON.parse(run('JSON.stringify([S.data.convert.ncw, S.data.convert.nhp])')), [90, 420], 'typed values survive');
    }
});

test('a file changed after the last check stops a save, before and after the confirmation', async () => {
    const { root, run } = await setup();
    run('Object.assign(S.data.convert, { ncw: 90, nhp: 420, ncwTyped: true }); update()');
    const mine = await fakeImage(112, 189, 2, 2, 60, 60);
    root.put('k.png', mine);
    await run('askSkin')('convert');
    assert.deepEqual([run('S.skin.stale'), run('S.skin.pending')], [true, null]);

    await run('reloadSkin')();
    await run('askSkin')('convert');
    assert.equal(run('S.skin.pending'), 'convert');
    run('globalThis.now = 5000');
    root.put('k.png', mine);
    const before = root.skin();
    await run('confirmSkin')();
    assert.equal(run('S.skin.stale'), true);
    assert.deepEqual(root.skin(), before);
});

test('nothing is written while another skin is being read', async () => {
    const { root, run } = await setup();
    const before = root.skin();
    run('S.reading = true; update()');
    assert.equal(run('$("panel").inert'), true);
    await run('centerSkin')();
    await run('askSkin')('convert');
    assert.deepEqual(root.skin(), before);
    assert.equal(run('S.skin.pending'), null);
});

test('To Etterna notices a changed note image', async () => {
    const { root, run } = await setup({ 'skin.ini': INI + '[Mania]\r\nKeys: 4\r\n' });
    await assert.rejects(run('etternaSkin')(run('S.skin'), 4), /No 4K note images/);
    assert.equal(await stale(run), false);
    root.put('Mania-note1.png', 'x');
    assert.equal(await stale(run), true);
});

test('a check that overlaps a save is ignored', async () => {
    const { root, run, tweak } = await setup();
    const fs = run('S.skin.fs');
    const times = fs.times;
    let release;
    // Only the check's own answer is held back, the save's calls go through
    fs.times = async rels => { fs.times = times; const out = await times(rels); await new Promise(done => { release = done; }); return out; };
    root.put('k.png', await fakeImage(112, 189, 2, 2, 100, 100));
    const check = run('checkDisk')();
    while (!release) await new Promise(done => setImmediate(done));
    await tweak(80, 400);
    release();
    await check;
    assert.equal(run('S.skin.stale'), false);
});

test('the dialog says what each backup holds, and tells two of one minute apart', async () => {
    const at = '_receptor backup/2026-12-22 21-35';
    const { run } = await setup({
        [`${at}-10/k.png`]: 'x', [`${at}-10/sub/kd.png`]: 'x', [`${at}-10/skin.ini`]: 'x',
        [`${at}-10 (2)/skin.ini`]: 'x',
        [`${at}-02/mania-stage-bottom-1k.png`]: 'x', [`${at}-02/k.png`]: 'x',
        '_receptor backup/2026-12-01 09-05-00/<img src=x>.png': 'x'
    });
    await run('openBackups')();
    const list = html(run, 'bkList');
    const rows = [...list.matchAll(/<span>(.*?)<\/span><span>(.*?)<\/span>/g)].map(m => `${m[1]} | ${m[2]}`);
    assert.deepEqual(rows, [
        '22 Dec 2026, 21:35:10 (2) | skin.ini only',
        '22 Dec 2026, 21:35:10 | 2 receptors and skin.ini',
        '22 Dec 2026, 21:35:02 | 2 files',
        '1 Dec 2026, 09:05 | 1 file'
    ]);
    assert.doesNotMatch(list, /<img/);
    run('askRestore(1)');
    assert.match(html(run, 'bkList'), /Put back 3 files from 22 Dec 2026, 21:35:10\?.*Restore 3 files/);
    assert.equal(html(run, 'bkList').match(/bkrow quiet/g).length, 3);
    assert.doesNotMatch(html(run, 'bkList'), /askRestore\(\d\)/);
    assert.doesNotMatch(html(run, 'bkList'), /from later saves/);
    run('S.skin.busy = true; renderBackups()');
    assert.match(html(run, 'bkList'), /primary" disabled/);
    run('askRestore(2)');
    assert.match(html(run, 'bkList'), /2 files from later saves are not in this backup and will stay as now\./);
});

test('an empty or unreadable list says so', async () => {
    const { run } = await setup();
    await run('openBackups')();
    assert.equal(run('$("bkMsg").textContent'), 'No backups yet. The app makes one each time you save into this skin.');
    run('$("backups").close(); S.skin.fs.backups = async () => { throw new Error("denied"); }');
    await run('openBackups')();
    assert.equal(run('$("bkMsg").textContent'), 'Could not read the backups: denied');
    run('$("backups").close(); delete S.skin.fs.backups'); // an older desktop app
    await run('openBackups')();
    assert.match(run('$("bkMsg").textContent'), /cannot list them/);
});

test('the desktop bridge passes backups, times and Show in folder on, and copes without them', async () => {
    const run = loadPage();
    const calls = [];
    run('(api) => { window.pywebview = { api }; }')({ show_in_folder: async (...a) => { calls.push(a); return false; } });
    const fs = run('bridgeFS')({ id: 3, name: 'a' });
    assert.deepEqual([fs.backups, fs.times], [undefined, undefined]);
    run('(fs) => { S.skin = { fs }; }')(fs);
    await run('showInFolder')();
    assert.deepEqual(calls, [[3, '']]);
    assert.equal(run('$("toast").textContent'), 'Could not open the folder.');
});
