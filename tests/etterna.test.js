// The Etterna noteskin made from a skin: the files the game would find, their geometry and the fallbacks.
const test = require('node:test');
const assert = require('node:assert');
const { loadPage, fakeImage, fakeSkin } = require('./load.js');

const run = loadPage();
const png = (w, h, l = 0, t = 0, r = w, b = h) => fakeImage(w, h, l, t, r, b);
const plain = x => JSON.parse(JSON.stringify(x)); // values made inside the page's realm

async function convert(files, keys = 4, opts = { name: 'My skin' }) {
    const fs = fakeSkin(files);
    const before = [...fs.store].map(([k, v]) => [k, v.join()]);
    fs.write = async () => assert.fail('the skin was written to');
    const ini = run('b => new SkinIni(b)')(await fs.read('skin.ini'));
    const res = await run('etternaSkin')({ fs, ini }, keys, opts);
    assert.deepStrictEqual([...fs.store].map(([k, v]) => [k, v.join()]), before);
    return res;
}

// A skin with every image osu! would look for by default
async function skin(ini, extra = {}) {
    const files = { 'skin.ini': ini };
    for (const k of ['1', '2', 'S']) {
        for (const s of ['', 'H', 'T']) files[`mania-note${k}${s}.png`] = await png(128, 64);
        files[`mania-note${k}L.png`] = await png(64, 300);
        files[`mania-key${k}.png`] = await png(100, 160, 0, 0, 100, 16);
        files[`mania-key${k}D.png`] = await png(100, 160);
    }
    return { ...files, ...extra };
}
const INI4 = '[General]\nVersion: 2.5\n[Mania]\nKeys: 4\nColumnWidth: 64,64,64,64\nHitPosition: 400\n';

const file = (res, name) => res.files.find(f => f.path.endsWith(`/${name}`));
const image = (res, name) => file(res, `${name} (doubleres).png`).canvas;
const alpha = (c, x, y) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data[(y * c.width + x) * 4 + 3];
// First and last row with anything in it, from the canvas's middle row
function span(c) {
    const rows = [...Array(c.height).keys()].filter(y => alpha(c, 64, y) > 128);
    return rows.length ? [rows[0] - c.height / 2, rows.at(-1) + 1 - c.height / 2] : null;
}
const tall = c => span(c)[1] - span(c)[0];

// ---- Etterna's lookup: NoteSkinManager::GetPath over the fallback folders, with NoteSkin.lua's Redir ----

// File names of the skins that are searched after ours (NoteSkins/common/common, NoteSkins/dance/default)
const COMMON = ['Fallback Explosion.lua', 'Fallback Receptor.lua', 'Fallback Tap Mine 8x1.png', 'Fallback Tap Note 4x1.png',
    'Fallback Tap Lift 4x1.png', 'Fallback Tap Fake 4x1.png', 'Fallback Hold Body active.png', 'Fallback HitMine Explosion.png',
    'Fallback Hold Tail Active.redir', 'Fallback Go Receptor.redir', '_blank.png'];
const DEFAULT = ['Down Receptor.lua', 'Down Tap Note.lua', 'Down Tap Lift.lua', 'Down Hold Body Active (doubleres).png',
    'Down Hold TopCap Active (doubleres).png',
    'Down Hold BottomCap Active (doubleres).png', 'Down Tap Explosion Bright.redir'];

const BLANK = new Set(['Hold Explosion', 'Roll Explosion']);
for (const s of ['Active', 'Inactive']) for (const k of ['Hold', 'Roll']) BLANK.add(`${k} Topcap ${s}`);
for (const n of ['Tap Explosion', 'Held Explosion']) for (const s of ['Bright', 'Dim']) BLANK.add(`${n} ${s}`);

const ELEMENTS = ['Tap Note', 'Tap Mine', 'Tap Lift', 'Tap Fake', 'Receptor', 'Explosion', 'Hold Explosion', 'Roll Explosion',
    'Tap Explosion Bright', 'Tap Explosion Dim', 'Held Explosion Bright', 'Held Explosion Dim', 'HitMine Explosion'];
for (const k of ['Hold', 'Roll']) {
    for (const p of ['Head', 'Topcap', 'Body', 'Bottomcap', 'Tail']) ELEMENTS.push(`${k} ${p} Active`, `${k} ${p} Inactive`);
}

function redir(button, element) {
    if (element === 'Receptor') return ['', 'Fallback Receptor'];
    if (element === 'Explosion') return ['', 'Fallback Over Receptor'];
    element = element.replace(/ (Active|Inactive)$/, '').replace(/^Roll /, 'Hold ');
    return [button, element === 'Tap Lift' || element === 'Tap Fake' ? 'Tap Note' : element];
}

function getPath(dirs, button, element) {
    const find = prefix => {
        for (const [i, dir] of dirs.entries()) {
            const m = dir.filter(f => f.toLowerCase().startsWith(prefix.toLowerCase()));
            assert.ok(m.length <= 1, `several files match "${prefix}": ${m}`);
            if (m.length) return { dir: i, file: m[0] };
        }
        return null;
    };
    return find(button ? `${button} ${element}` : element) || (button ? find(`Fallback ${element}`) : null);
}

for (const [keys, game] of [[4, 'dance'], [7, 'kb7']]) {
    test(`${keys}K: the game finds exactly one file for everything it asks for`, async () => {
        const ini = `[Mania]\nKeys: ${keys}\n`;
        const res = await convert(await skin(ini), keys);
        const buttons = plain(run('ETTERNA_GAMES')[keys].lanes);
        assert.strictEqual(res.game, game);
        assert.strictEqual(res.files.length, 4 + keys * 7);
        assert.ok(res.files.every(f => f.path.startsWith(`NoteSkins/${game}/My_skin/`)));
        const ours = res.files.map(f => f.path.split('/').pop());
        const dirs = [ours, COMMON, DEFAULT, COMMON];
        for (const button of buttons) {
            for (const element of ELEMENTS) {
                if (BLANK.has(element)) continue;
                const [b, e] = redir(button, element);
                const found = getPath(dirs, b, e);
                assert.ok(found, `${button} ${element}: nothing found`);
                const fromCommon = element === 'Tap Mine' || element === 'HitMine Explosion';
                assert.strictEqual(found.dir === 0, !fromCommon, `${button} ${element}: ${found.file}`);
            }
            // What our receptor files load
            assert.strictEqual(getPath(dirs, button, 'Explosion').dir, 1);
            for (const element of ['Go Receptor', 'Pressed Receptor']) {
                assert.strictEqual(getPath(dirs, button, element).file, `${button} ${element} (doubleres).png`);
            }
        }
        assert.match(file(res, 'metrics.ini').text, /^\[Global\]\nFallbackNoteSkin=common\n/);
        for (const flip of ['FlipHeadAndTail', 'FlipHoldBody']) assert.match(file(res, 'metrics.ini').text, new RegExp(`\\n${flip}WhenReverse=1\\n`));
        // The Lua that redir() above stands for
        const lua = file(res, 'NoteSkin.lua').text;
        for (const line of ['return "", "Fallback Receptor"', 'return "", "Fallback Over Receptor"', 'sElement:gsub(" Active$", ""):gsub(" Inactive$", "")', 'sElement:gsub("^Roll ", "Hold ")', 'return sButton, sElement']) {
            assert.ok(lua.includes(line), line);
        }
        assert.match(file(res, 'Fallback Over Receptor.lua').text, /"Pressed Receptor"\),\s+InitCommand = function\(self\) self:visible\(false\) end/);
        for (const name of BLANK) assert.ok(!ours.some(f => f.includes(name)));
        assert.strictEqual(res.lanes.length, keys);
        assert.strictEqual(res.lanes[0].button, buttons[0]);
        assert.strictEqual(res.lanes[0].note, image(res, `${buttons[0]} Tap Note`));
    });
}

test('note and receptor centers line up for HitPosition, and the images have osu!\'s proportions', async () => {
    const res = await convert(await skin(INI4));
    const note = image(res, 'Left Tap Note');
    // 128×64 on a 64-unit column: 32 units tall, hit with its center 16 above HitPosition 400
    assert.deepStrictEqual([note.width, note.height], [128, 64]);
    assert.deepStrictEqual(span(note), [-32, 32]);
    // The key image is 100 units tall from the screen bottom (480): its opaque part is y 380..390,
    // that is -4..6 units around the note's center at 384, at 2 px per unit
    const rec = image(res, 'Left Go Receptor');
    assert.deepStrictEqual([rec.width, rec.height], [128, 24]);
    assert.deepStrictEqual(span(rec), [-8, 12]);
    assert.deepStrictEqual([image(res, 'Left Hold Body').width, image(res, 'Left Hold Body').height], [128, 128]);
    assert.ok(!file(res, 'metrics.ini').text.includes('[Left]'));
});

test('@2x is preferred, and an "@2x" written in skin.ini is ignored', async () => {
    const files = await skin(INI4 + 'NoteImage0: big@2x\nKeyImage0: key@2x\n', {
        'big.png': await png(128, 128), 'big@2x.png': await png(256, 64), 'key@2x.png': await png(200, 320, 0, 0, 200, 32)
    });
    const res = await convert(files);
    // 16 units tall, with its bottom edge where the other lanes' 32 unit notes have theirs
    assert.deepStrictEqual(span(image(res, 'Left Tap Note')), [0, 32]);
    // Same size on screen as the 1x key
    assert.deepStrictEqual(span(image(res, 'Left Go Receptor')), [-8, 12]);
});

test('missing head and tail fall back to the note', async () => {
    const files = await skin(INI4);
    for (const k of ['1', '2']) for (const s of ['H', 'T']) delete files[`mania-note${k}${s}.png`];
    const res = await convert(files);
    assert.strictEqual(image(res, 'Left Hold Head').height, 64);
    assert.strictEqual(image(res, 'Left Hold Tail').height, 64);
    assert.ok(res.notes.includes('All lanes: no hold head image; the note is used.'));
    assert.ok(res.notes.includes('All lanes: no hold tail image; the hold head is used.'));
});

test('a shorter tail is drawn mirrored in downscroll, ends where the note does, and leaves the body end alone', async () => {
    // 128×32 tail, art in its top quarter: 16 units tall against a 32 unit note
    const files = await skin(INI4, { 'mania-note1T.png': await png(128, 32, 0, 0, 128, 8) });
    const down = await convert(files);
    // Its box is bottom-aligned with the note's (0..32 px); mirrored, the art is at the bottom of it
    assert.deepStrictEqual(span(image(down, 'Left Hold Tail')), [24, 32]);
    // osu!stable ends the body half a head before the release point, whatever the tail's height
    assert.strictEqual(down.lanes[0].tailOffset, 0);
    const upscroll = await convert(files, 4, { name: 'x', upscroll: true });
    assert.deepStrictEqual(span(image(upscroll, 'Left Hold Tail')), [-32, -24]);
    const noFlip = await convert({ ...files, 'skin.ini': INI4 + 'NoteFlipWhenUpsideDown: 0\n' }, 4, { name: 'x', upscroll: true });
    // Not flipped in osu!: the art stays where downscroll had it, inside the box top-aligned with the note's
    assert.deepStrictEqual(span(image(noFlip, 'Left Hold Tail')), [-8, 0]);
});

test('an UpsideDown skin: notes and keys are mirrored as osu! does, unless skin.ini says not to', async () => {
    // Note and head with art in their top quarter; the key's 100 px at 1x are 62.5 units, 125 px, its art the top 12.5
    const files = await skin(INI4 + 'UpsideDown: 1\n', { 'mania-note1.png': await png(128, 128, 0, 0, 128, 32), 'mania-note1H.png': await png(128, 128, 0, 0, 128, 32) });
    const down = await convert(files);
    const up = await convert(files, 4, { name: 'x', upscroll: true });
    for (const part of ['Tap Note', 'Hold Head', 'Go Receptor']) {
        const [top, bottom] = span(image(down, `Left ${part}`));
        assert.deepStrictEqual(span(image(up, `Left ${part}`)), [-bottom, -top], part);
    }
    assert.ok(!up.notes.some(n => n.includes('not mirrored')));
    const kept = await convert({ ...files, 'skin.ini': INI4 + 'UpsideDown: 1\nNoteFlipWhenUpsideDown: 0\nKeyFlipWhenUpsideDown: 0\n' }, 4, { name: 'x', upscroll: true });
    assert.deepStrictEqual(span(image(kept, 'Left Tap Note')), span(image(down, 'Left Tap Note')));
    // Still hung from the top of the screen, but its art is at the top of its box
    assert.ok(span(image(kept, 'Left Go Receptor'))[0] < span(image(up, 'Left Go Receptor'))[0]);
});

test('animated images use their first frame', async () => {
    const res = await convert(await skin(INI4 + 'NoteImage0: anim\n', {
        'anim-0.png': await png(128, 32), 'anim-1.png': await png(128, 128), 'anim.png': await png(128, 96)
    }));
    assert.strictEqual(tall(image(res, 'Left Tap Note')), 32);
    assert.ok(res.notes.includes('Left: animated images: only the first frame is used.'));
});

test('1×1 images are blank on purpose, missing ones are substituted and reported', async () => {
    const files = await skin(INI4 + 'NoteImage1L: nothing\nKeyImage2: nothing\nKeyImage3: blank\n', { 'blank.png': await png(1, 1) });
    files['mania-note1T.png'] = await png(1, 1);
    const res = await convert(files);
    assert.strictEqual(span(image(res, 'Left Hold Tail')), null);
    assert.strictEqual(span(image(res, 'Right Go Receptor')), null);
    assert.ok(res.notes.some(n => n.startsWith('Right: the receptor image is blank')));
    assert.ok(res.notes.includes('Down: no hold body image; another lane\'s body is used.'));
    assert.ok(res.notes.includes('Up: no receptor image; a faded note stands in.'));
    const faded = image(res, 'Up Go Receptor');
    assert.strictEqual(alpha(faded, 64, faded.height / 2), 89);
});

test('a key listed twice: the last value wins', async () => {
    const res = await convert(await skin(INI4 + 'NoteImage0: a\nNoteImage0: b\nColumnWidth: 128\n', {
        'a.png': await png(128, 128), 'b.png': await png(128, 32)
    }));
    // The last ColumnWidth (128) is also the note height scale: 32/128 × 128 units at 1 px per unit
    assert.strictEqual(tall(image(res, 'Left Tap Note')), 32);
});

test('a long body gives a tile whose ends meet', async () => {
    // opaque down to the middle of the slice that is used (rows 256 to 358): top row and bottom row differ
    const res = await convert(await skin(INI4, { 'mania-note1L.png': await png(64, 1000, 0, 0, 64, 307) }));
    const body = image(res, 'Left Hold Body');
    assert.strictEqual(alpha(body, 64, 0), alpha(body, 64, 127));
});

// A body image: clear rows, then a narrow end, then straight down to the bottom
async function bodyImage(W, H, clear, straight, a = 255) {
    const c = run('document').createElement('canvas');
    c.width = W;
    c.height = H;
    const { data } = c.getContext('2d').getImageData(0, 0, W, H);
    for (let y = clear; y < H; y++) {
        const x = y < straight ? W / 4 : 0;
        for (let i = y * W + x; i < y * W + W - x; i++) data.set([255, 255, 255, a], i * 4);
    }
    return new Uint8Array(await (await new Promise(done => c.toBlob(done))).arrayBuffer());
}

test('percy bodies: the clear rows shorten the hold and the end becomes the bottom cap', async () => {
    const files = await skin(INI4, { 'mania-note1L.png': await bodyImage(64, 1000, 10, 30), 'mania-note1T.png': await png(1, 1) });
    const res = await convert(files);
    // A body row is 1/1.6 units, so 1.25 px here. Rows 10..30, head side first
    const cap = image(res, 'Left Hold Bottomcap');
    assert.deepStrictEqual([cap.width, cap.height], [128, 32]); // 25 rows, then clear ones up to a power of two
    assert.ok(alpha(cap, 64, 2) > 200 && alpha(cap, 64, 22) > 200 && alpha(cap, 64, 25) === 0 && alpha(cap, 4, 12) < 20);
    assert.strictEqual(span(image(res, 'Left Hold Tail')), null);
    // 30 rows = 37.5 px = 18.75 units short of the tail's center; the size of the blank tail does not matter
    assert.strictEqual(res.lanes[0].tailOffset, -19);
    assert.match(file(res, 'metrics.ini').text, /StopDrawingHoldBodyOffsetFromTail=-19\n/);
    assert.ok(res.notes.some(n => n.startsWith('Left, Right: percy hold body')));
    assert.strictEqual((await convert(files, 4, { name: 'x', upscroll: true })).lanes[0].tailOffset, -19);
    const offset = async change => (await convert({ ...files, ...change })).lanes[0].tailOffset;
    assert.strictEqual(await offset({ 'mania-note1T.png': await png(128, 64) }), -19, 'a tail with art does not undo the gap');
    const twice = await png(1, 1);
    assert.strictEqual(await offset({ 'mania-note1L.png': twice, 'mania-note1L@2x.png': await bodyImage(128, 2000, 20, 60) }), -19, '@2x');
    // Repeated from the head, or stretched, osu! does not show the top of the image at its own size
    for (const style of ['NoteBodyStyle: 2', 'NoteBodyStyle: 0', 'NoteBodyStyle: 1\nNoteBodyStyle0: 0']) {
        assert.strictEqual(await offset({ 'skin.ini': INI4 + style + '\n' }), 0, style);
    }
});

test('a see-through hold gets no bright line where Etterna draws the end over the body', async () => {
    const files = await skin(INI4, { 'mania-note1L.png': await bodyImage(64, 1000, 10, 30, 180), 'mania-note1T.png': await png(1, 1) });
    for (const upscroll of [false, true]) {
        const cap = image(await convert(files, 4, { name: 'x', upscroll }), 'Left Hold Bottomcap');
        assert.deepStrictEqual([0, 1].map(y => alpha(cap, 64, y) > 100), [upscroll, upscroll]);
        assert.ok(alpha(cap, 64, 2) > 150);
        if (!upscroll) assert.ok(alpha(cap, 64, 0) === 0 && Math.abs(alpha(cap, 64, 1) - 63) < 5, 'the second row stays in part');
    }
});

test('a percy gap has the size it has in osu!stable', async () => {
    // Measured in a 1080p recording: ColumnWidth 70, 148 px wide body, art from row 85. The hold's end was
    // 119.5 screen px (53.1 units) below the body's start, which was half a head above the release point.
    const res = await convert(await skin(INI4.replace('64,64,64,64', '70,70,70,70'), { 'mania-note1L.png': await bodyImage(148, 2000, 85, 85) }));
    assert.strictEqual(res.lanes[0].tailOffset, -Math.round(53.125 / 70 * 64));
    assert.strictEqual(res.lanes[0].cap.height, 2);
});

test('a percy gap many widths long is found whole, and the repeated tile has no hole', async () => {
    const res = await convert(await skin(INI4, { 'mania-note1L.png': await bodyImage(64, 4000, 300, 300) }));
    assert.strictEqual(res.lanes[0].tailOffset, -187); // 300 rows at 1.6 per unit
    const body = image(res, 'Left Hold Body');
    for (let y = 0; y < 128; y++) assert.strictEqual(alpha(body, 64, y), 255, `row ${y}`);
    // Little left below the gap: still only visible rows
    const short = image(await convert(await skin(INI4, { 'mania-note1L.png': await bodyImage(64, 1000, 950, 950) })), 'Left Hold Body');
    for (let y = 0; y < 128; y++) assert.ok(alpha(short, 64, y) > 200, `row ${y}: ${alpha(short, 64, y)}`);
});

test('the body starts and ends by the head, which can be taller or shorter than the note', async () => {
    const offsets = async h => {
        const l = (await convert(await skin(INI4, { 'mania-note1H.png': await png(128, h) }))).lanes[0];
        return [l.headOffset, l.tailOffset];
    };
    // Note 32 units tall; both are hit with the bottom edge, so a 64 unit head's center is 16 units further up
    assert.deepStrictEqual(await offsets(128), [16, 16]);
    assert.deepStrictEqual(await offsets(32), [-8, -8]);
});

test('without any readable body image a bar stands in', async () => {
    const none = await skin(INI4), broken = await skin(INI4);
    for (const k of ['1', '2']) {
        delete none[`mania-note${k}L.png`];
        broken[`mania-note${k}L.png`] = new Uint8Array([1, 2, 3]);
    }
    for (const files of [none, broken]) {
        const res = await convert(files);
        assert.strictEqual(alpha(image(res, 'Left Hold Body'), 64, 64), 160);
        assert.ok(res.notes.includes('All lanes: no hold body image; a plain bar stands in.'));
    }
});

test('odd skin.ini values neither hang nor break the conversion', async () => {
    const res = await convert(await skin('[General]\nVersion: 2.4\n[Mania]\nKeys: 4\nconstructor: 1\n__proto__: 1\nNoteBodyStyle:\n' +
        'ColumnWidth: 64,-64,1e9,0.0000001\nWidthForNoteHeightScale: 0.0000001\n'));
    assert.ok(res.lanes.every(l => l.stretched));
    const rec = run('skinReceptors')({ mania: () => [0, 1], values: () => ({ columnwidth: '64,-64,1e9,0.0000001' }), allValues: () => ({}) }, 4);
    assert.deepStrictEqual(plain(rec.widths), [64, run('INI_DEFAULTS').ColumnWidth, 1000, 1]);
});

test('renaming changes only the folder', async () => {
    const res = await convert(await skin(INI4));
    const names = res.files.map(f => f.path.split('/').pop());
    run('etternaRename')(res, 'Other one');
    assert.strictEqual(res.name, 'Other_one');
    assert.deepStrictEqual(plain(res.files.map(f => f.path)), plain(names.map(n => `NoteSkins/dance/Other_one/${n}`)));
});

test('an end that fades over more than a lane is squeezed into one', async () => {
    const res = await convert(await skin(INI4, { 'mania-note1L.png': await bodyImage(64, 1000, 0, 200) }));
    assert.strictEqual(res.lanes[0].cap.height, 128);
    assert.strictEqual(res.lanes[0].tailOffset, -64);
});

test('a stretched body is one image that Etterna stretches too', async () => {
    const files = await skin(INI4 + 'NoteBodyStyle: 0\n', { 'mania-note1L.png': await png(64, 400, 0, 0, 64, 200) });
    const res = await convert(files);
    const body = image(res, 'Left Hold Body');
    assert.strictEqual(body.height, 512);
    // Clear lower half in osu! downscroll is the head's side, which is this image's top
    assert.ok(alpha(body, 64, 100) < 20 && alpha(body, 64, 400) > 200);
    assert.match(file(res, 'metrics.ini').text, /\[Left\][^[]*UseStretchHolds=1/);
    // Skin versions before 2.5 stretch unless they say otherwise
    assert.ok((await convert({ ...files, 'skin.ini': INI4.replace('2.5', '2.4') })).lanes[0].stretched);
    assert.ok(!(await convert({ ...files, 'skin.ini': INI4 })).lanes[0].stretched);
});

test('receptors are drawn over the notes, unless the skin sets KeysUnderNotes', async () => {
    const lua = (res, name) => file(res, name)?.text;
    const over = await convert(await skin(INI4));
    // The game tells only the normal receptor about key presses
    assert.match(lua(over, 'Fallback Receptor.lua'), /PressCommand = function\(self\) MESSAGEMAN:Broadcast\("OsuPress" \.\. sButton\)/);
    assert.match(lua(over, 'Fallback Over Receptor.lua'), /\["OsuPress" \.\. sButton \.\. "MessageCommand"\] = /);
    assert.ok(over.over);
    const under = await convert(await skin(INI4 + 'KeysUnderNotes: 1\n'));
    assert.ok(!under.over && !lua(under, 'Fallback Over Receptor.lua') && !lua(under, 'NoteSkin.lua').includes('Over'));
    assert.match(lua(under, 'Fallback Receptor.lua'), /"Pressed Receptor"\),\s+InitCommand = .*\s+PressCommand = /);
});

test('arrows of different heights keep their bottom edges in line, and each lane its own hold end', async () => {
    // Outer lanes 144 px tall, inner lanes 112: as in a skin whose left / right arrows are a little taller
    const files = await skin(INI4);
    for (const s of ['', 'H']) Object.assign(files, { [`mania-note1${s}.png`]: await png(128, 144), [`mania-note2${s}.png`]: await png(128, 112) });
    for (const upscroll of [false, true]) {
        const res = await convert(files, 4, { name: 'x', upscroll });
        const edges = ['Left', 'Down', 'Up', 'Right'].map(b => span(image(res, `${b} Hold Head`))[upscroll ? 0 : 1]);
        assert.deepStrictEqual(edges, Array(4).fill(upscroll ? -72 : 72));
        // A hold stops half a head from that edge: 16 px (8 units) nearer to it in the inner lanes
        assert.deepStrictEqual(plain(res.lanes.map(l => l.tailOffset)), [0, -8, -8, 0].map(x => x || 0));
    }
});

test('a rounded end is taken whole, down to where the sides are straight', async () => {
    // A half circle 148 px wide on a body with a 4 px outline, like many percy skins
    const W = 148, H = 2000, R = W / 2, clear = 85, c = run('document').createElement('canvas');
    c.width = W;
    c.height = H;
    const { data } = c.getContext('2d').getImageData(0, 0, W, H);
    for (let y = clear; y < H; y++) for (let x = 0; x < W; x++) {
        const dy = Math.max(0, clear + R - y - 0.5), d = R - Math.hypot(x + 0.5 - R, dy);
        const i = (y * W + x) * 4;
        data.fill(d < 4 ? 170 : 85, i, i + 3);
        data[i + 3] = 255 * Math.min(1, Math.max(0, d + 0.5));
    }
    const img = { W, H, canvas: c, ab: { top: clear, bottom: H } };
    const end = run('etternaEnd')(img);
    assert.strictEqual(end.clear, clear);
    assert.ok(end.rows >= clear + R - 10 && end.rows <= clear + R, `end at row ${end.rows}`);
});

test('swap23 gives Down and Up each other\'s osu! lane, in 4K only', async () => {
    const files = await skin(INI4 + 'NoteImage1: two\nNoteImage2: three\n', { 'two.png': await png(128, 32), 'three.png': await png(128, 96) });
    assert.strictEqual(tall(image(await convert(files), 'Down Tap Note')), 32);
    const res = await convert(files, 4, { name: 'x', swap23: true });
    assert.strictEqual(tall(image(res, 'Down Tap Note')), 96);
    assert.strictEqual(tall(image(res, 'Up Tap Note')), 32);
    assert.strictEqual(tall(image(res, 'Left Tap Note')), 64);
    const seven = await convert(await skin('[Mania]\nKeys: 7\nNoteImage1: two\n', { 'two.png': await png(128, 32) }), 7, { name: 'x', swap23: true });
    assert.ok(tall(image(seven, 'Key2 Tap Note')) < tall(image(seven, 'Key3 Tap Note')));
});

test('the folder name is safe for Windows and for Etterna\'s option strings', () => {
    const name = run('etternaName');
    assert.strictEqual(name('Rakanovan Circle 2026'), 'Rakanovan_Circle_2026');
    assert.strictEqual(name(' - a<b>:"c"/d\\e|f?g*, h. '), 'a_b_c_d_e_f_g_h');
    assert.strictEqual(name('boj!mania [v2.0]...'), 'boj_mania_v2.0');
    assert.strictEqual(name('薄磗（紫面頭）'), '薄磗_紫面頭');
    for (const taken of ['default', 'Dark', 'CON', 'c500', '2.5x', 'C-4', 'M-16', 'minfinite', 'SubtractByZero', 'retrobar']) assert.strictEqual(name(taken), `osu-${taken}`);
    assert.strictEqual(name('...'), 'osu-skin');
    assert.ok(name('a'.repeat(200)).length <= 60);
    assert.strictEqual(name('a'.repeat(59) + '𠀀b'), 'a'.repeat(59) + '𠀀');
});

test('a skin without the key mode or without note images is refused', async () => {
    await assert.rejects(convert(await skin(INI4), 7), /no \[Mania\] section for 7K/);
    await assert.rejects(convert({ 'skin.ini': INI4 }), /No 4K note images/);
    await assert.rejects(convert(await skin('[Mania]\nKeys: 5\n'), 5), /Only 4K and 7K/);
});

test('the ZIP holds every file under NoteSkins', async () => {
    const res = await convert(await skin(INI4));
    run('z => { globalThis.JSZip = z }')(class {
        constructor() { this.files = []; }
        file(path, data) { this.files.push([path, data.length]); }
        async generateAsync() { return this.files; }
    });
    const zipped = await run('etternaZip')(res);
    assert.deepStrictEqual(Array.from(zipped, f => f[0]), Array.from(res.files, f => f.path));
    assert.ok(zipped.every(f => f[1] > 0));
});

test('stage-bottom lane cover: geometry matches the real game example', async () => {
    const ini = '[General]\nVersion: 2.5\n[Mania]\nKeys: 4\nColumnWidth: 65.5,65.5,65.5,65.5\nColumnSpacing: -0.5,-0.5,-0.5\nHitPosition: 455\n';
    const files = await skin(ini, { 'mania-stage-bottom.png': await png(380, 576) });
    for (const k of ['1', '2']) files[`mania-note${k}.png`] = await png(150, 146);
    const res = await convert(files);
    assert.ok(res.cover);
    assert.deepStrictEqual([res.cover.w, res.cover.h], [380, 576]);
    assert.strictEqual(res.cover.canvas, file(res, 'Fallback Cover.png').canvas);
    const lua = file(res, 'Fallback Over Receptor.lua').text;
    const match = lua.match(/Condition = sButton == "(\w+)",\s+Texture = NOTESKIN:GetPath\("Fallback", "Cover"\),\s+InitCommand = function\(self\) self:zoomto\(([^,]+), ([^)]+)\):xy\(([^,]+), ([^)]+)\) end/);
    assert.ok(match, lua);
    assert.strictEqual(match[1], 'Right');
    const [w, h, x, y] = match.slice(2).map(Number);
    assert.strictEqual(w, 372.549);
    assert.strictEqual(h, 564.706);
    assert.ok(Math.abs(x - -95.3) < 0.4, `x=${x}`);
    assert.ok(Math.abs(y - -226.6) < 0.2, `y=${y}`);
    assert.ok(lua.indexOf('LoadActor(NOTESKIN:GetPath(sButton, "Explosion"))') < lua.indexOf('Fallback", "Cover"'));
});

test('stage-bottom lane cover: 7K hangs on the last lane, and an absurd spacing stays a number', async () => {
    const at = lua => lua.match(/== "(\w+)"[^]*:xy\(([^,]+), /).slice(1);
    const over = async (ini, keys) => file(await convert(await skin(ini, { 'mania-stage-bottom.png': await png(380, 576), 'mania-noteS.png': await png(64, 64) }), keys), 'Fallback Over Receptor.lua').text;
    const seven = '[Mania]\nKeys: 7\nColumnWidth: 64\nHitPosition: 430\n';
    assert.deepStrictEqual(at(await over(seven, 7)), ['Key7', '-192']);
    assert.deepStrictEqual(at(await over(seven + 'ColumnSpacing: 10\n', 7)), ['Key7', '-222']);
    assert.ok(Number.isFinite(+at(await over(INI4 + 'ColumnSpacing: 1e308\n', 4))[1]));
});

test('stage-bottom lane cover: @2x counts half, StageBottom name wins, animation and broken images note cleanly', async () => {
    const twice = await convert(await skin(INI4, { 'mania-stage-bottom@2x.png': await png(760, 1152), 'mania-stage-bottom.png': await png(100, 100) }));
    assert.deepStrictEqual([twice.cover.w, twice.cover.h], [380, 576]);
    assert.deepStrictEqual([twice.cover.canvas.width, twice.cover.canvas.height], [760, 1152]);

    const named = await convert(await skin(INI4 + 'StageBottom: my-cover\n', {
        'mania-stage-bottom.png': await png(100, 100), 'my-cover.png': await png(200, 300)
    }));
    assert.deepStrictEqual([named.cover.w, named.cover.h], [200, 300]);
    const namedLua = file(named, 'Fallback Over Receptor.lua').text;
    assert.ok(!namedLua.includes('my-cover'));

    const anim = await convert(await skin(INI4, { 'mania-stage-bottom-0.png': await png(200, 300), 'mania-stage-bottom-1.png': await png(200, 400) }));
    assert.deepStrictEqual([anim.cover.w, anim.cover.h], [200, 300]);
    assert.ok(anim.notes.some(n => n.includes('stage-bottom') && n.includes('first frame')));

    const broken = await convert(await skin(INI4, { 'mania-stage-bottom.png': new Uint8Array([1, 2, 3]) }));
    assert.strictEqual(broken.cover, null);
    assert.ok(!file(broken, 'Fallback Cover.png'));
    assert.ok(broken.notes.some(n => n.includes('stage-bottom') && n.includes('not a readable PNG')));
});

test('stage-bottom lane cover: absent or blank leaves no cover file or Lua', async () => {
    for (const extra of [{}, { 'mania-stage-bottom.png': await png(1, 1) }, { 'mania-stage-bottom.png': await png(200, 300, 0, 0, 0, 0) }]) {
        const res = await convert(await skin(INI4, extra));
        assert.strictEqual(res.cover, null);
        assert.ok(!file(res, 'Fallback Cover.png'));
        for (const f of res.files.filter(f => f.path.endsWith('.lua'))) assert.ok(!f.text.includes('Cover'), f.path);
    }
    const under = await convert(await skin(INI4 + 'KeysUnderNotes: 1\n'));
    assert.strictEqual(under.cover, null);
    assert.ok(!file(under, 'Fallback Over Receptor.lua'));
    assert.ok(!file(under, 'NoteSkin.lua').text.includes('sElement == "Explosion"'));
});

test('stage-bottom lane cover: KeysUnderNotes 1 keeps its own receptor and adds the minimal overlay', async () => {
    const res = await convert(await skin(INI4 + 'KeysUnderNotes: 1\n', { 'mania-stage-bottom.png': await png(256, 400) }));
    assert.ok(!res.over && res.cover);
    assert.ok(file(res, 'Fallback Cover.png'));
    assert.ok(file(res, 'NoteSkin.lua').text.includes('return "", "Fallback Over Receptor"'));
    assert.match(file(res, 'Fallback Receptor.lua').text, /"Pressed Receptor"\),\s+InitCommand = .*\s+PressCommand = /);
    const over = file(res, 'Fallback Over Receptor.lua').text;
    assert.ok(!over.includes('Go Receptor') && !over.includes('Pressed Receptor'));
    assert.match(over, /LoadActor\(NOTESKIN:GetPath\(sButton, "Explosion"\)\),\s+Def\.Sprite \{/);
});

test('stage-bottom lane cover: upscroll and UpsideDown skip it with a note', async () => {
    const files = await skin(INI4, { 'mania-stage-bottom.png': await png(256, 400) });
    for (const [f, opts] of [[files, { name: 'x', upscroll: true }], [{ ...files, 'skin.ini': INI4 + 'UpsideDown: 1\n' }, { name: 'x' }]]) {
        const res = await convert(f, 4, opts);
        assert.strictEqual(res.cover, null);
        assert.ok(!file(res, 'Fallback Cover.png'));
        assert.ok(!file(res, 'Fallback Over Receptor.lua').text.includes('Cover'));
        assert.ok(res.notes.includes('The lane cover (stage-bottom image) is not carried over for upscroll.'));
    }
    const blank = await convert(await skin(INI4, { 'mania-stage-bottom.png': await png(1, 1) }), 4, { name: 'x', upscroll: true });
    assert.strictEqual(blank.cover, null);
    assert.ok(!blank.notes.some(n => n.includes('stage-bottom')));
});

test('stage-bottom lane cover: 7K targets Key7 and noteskinToOsu still reads our noteskin back', async () => {
    const res = await convert(await skin('[General]\nVersion: 2.5\n[Mania]\nKeys: 7\nColumnWidth: 64,64,64,64,64,64,64\nHitPosition: 400\n', {
        'mania-stage-bottom.png': await png(448, 300)
    }), 7);
    assert.match(file(res, 'Fallback Over Receptor.lua').text, /Condition = sButton == "Key7"/);

    // Converting our own 4K noteskin with a cover back to osu! must not break
    const withCover = await convert(await skin(INI4, { 'mania-stage-bottom.png': await png(256, 400) }));
    const entries = await Promise.all(withCover.files.map(async f => [
        f.path.replace(/^NoteSkins\//, ''),
        f.canvas ? new Uint8Array(await (await new Promise(done => f.canvas.toBlob(done))).arrayBuffer()) : new TextEncoder().encode(f.text)
    ]));
    entries.push(['common/common/_blank.png', await png(2, 2, 0, 0, 0, 0)]);
    entries.push(['common/common/Fallback Hold Tail Active.redir', new TextEncoder().encode('_blank')]);
    const src = {
        list: async folder => entries.map(([p]) => p).filter(p => p.toLowerCase().startsWith(`${folder.toLowerCase()}/`))
            .map(p => p.slice(folder.length + 1)).filter(n => !n.includes('/')),
        read: async path => entries.find(([p]) => p.toLowerCase() === path.toLowerCase())?.[1] ?? null
    };
    const back = await run('noteskinToOsu')(src, 'dance', 'My_skin');
    assert.strictEqual(back.keys, 4);
    assert.ok(back.files.length > 0);
});

test('borders for a smaller play screen: only when asked for, past the top and bottom, and only in play', async () => {
    const quads = res => [...file(res, 'Fallback Over Receptor.lua').text.matchAll(
        /Condition = sButton == "(\w+)" and \(Var "LoadingScreen" or ""\):find\("Gameplay"\) ~= nil and small,\s+InitCommand = function\(self\) self:zoomto\(10000, 10000\):y\(([^)]+)\)/g)]
        .map(m => [m[1], +m[2]]);
    assert.deepStrictEqual(quads(await convert(await skin(INI4))), []);
    // Notes 32 units tall on HitPosition 400: the receptors' center is 384 from the top, 96 in upscroll
    assert.deepStrictEqual(quads(await convert(await skin(INI4), 4, { borders: true })), [['Right', -384 - 5000], ['Right', 96 + 5000]]);
    assert.deepStrictEqual(quads(await convert(await skin(INI4), 4, { borders: true, upscroll: true })), [['Right', -96 - 5000], ['Right', 384 + 5000]]);
    assert.match(file(await convert(await skin(INI4), 4, { borders: true }), 'Fallback Over Receptor.lua').text, /^local config = .*\nlocal small = .*\["4K"\].*ScreenZoom or 1\) < 1\n/);
    // Receptors under the notes: the borders still get their layer
    const under = await convert(await skin(INI4 + 'KeysUnderNotes: 1\n'), 4, { borders: true });
    assert.ok(!under.over && quads(under).length === 2 && file(under, 'NoteSkin.lua').text.includes('Fallback Over Receptor'));
});
