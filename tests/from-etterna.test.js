// The osu! skin made from a noteskin: how the noteskin's files are found, and where the images land.
const test = require('node:test');
const assert = require('node:assert');
const { loadPage, fakeImage } = require('./load.js');

const run = loadPage();
const LANES = ['Left', 'Down', 'Up', 'Right'];

// w×h, white inside [l, r) × [t, b)
const png = (w, h, l = 0, t = 0, r = w, b = h) => fakeImage(w, h, l, t, r, b);
// Cells of cw×ch side by side / below each other, each one opaque colour
function grid(cw, ch, colours) {
    const w = cw * colours[0].length, h = ch * colours.length;
    const px = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([...colours[Math.floor(y / ch)][Math.floor(x / cw)], 255], (y * w + x) * 4);
    return new Uint8Array(Buffer.concat([Buffer.from(new Uint16Array([w, h]).buffer), Buffer.from(px)]));
}

// files: paths under NoteSkins. Lookups ignore case, as on Windows.
function source(files) {
    const all = Object.entries(files);
    return {
        list: async folder => all.map(([p]) => p).filter(p => p.toLowerCase().startsWith(`${folder.toLowerCase()}/`))
            .map(p => p.slice(folder.length + 1)).filter(n => !n.includes('/')),
        read: async path => {
            const found = all.find(([p]) => p.toLowerCase() === path.toLowerCase());
            return found ? (typeof found[1] === 'string' ? new TextEncoder().encode(found[1]) : found[1]) : null;
        }
    };
}
const convert = (files, opts, game = 'dance', name = 'Mine') => run('noteskinToOsu')(source(files), game, name, opts);

// The [Mania] section as the page reads it, and the image a key of it names
function read(res) {
    const ini = run('s => new SkinIni(new TextEncoder().encode(s))')(res.section);
    const v = ini.values(ini.mania(res.keys));
    return { v, image: key => res.files.find(f => f.path === `${v[key.toLowerCase()]}@2x.png`).canvas };
}
const pixel = (c, x, y) => [...c.getContext('2d').getImageData(0, 0, c.width, c.height).data.slice((y * c.width + x) * 4, (y * c.width + x) * 4 + 4)];
const alpha = (c, x, y) => pixel(c, x, y)[3];
// First and last+1 row with anything in column x
function span(c, x = c.width >> 1) {
    const rows = [...Array(c.height).keys()].filter(y => alpha(c, x, y) > 128);
    return rows.length ? [rows[0], rows.at(-1) + 1] : null;
}

// A receptor made of a base and a flash that only a press shows, and an arrow pointing down
const COMMON = {
    'common/common/metrics.ini': '[NoteDisplay]\nStopDrawingHoldBodyOffsetFromTail=-32\n',
    'common/common/Fallback Hold Tail Active.redir': '_blank',
    'common/common/_blank.png': null
};
async function skin(extra = {}) {
    return {
        ...COMMON,
        'common/common/_blank.png': await png(2, 2, 0, 0, 0, 0),
        'dance/Mine/NoteSkin.lua': `local ret = ... or {}
ret.RedirTable = { Left = "Down", Down = "Down", Up = "Down", Right = "Down" }
ret.Redir = function(sButton, sElement)
	if string.find(sElement, "Head") then sElement = "Tap Note" end
	return ret.RedirTable[sButton], sElement
end
ret.Rotate = { Up = 180, Down = 0, Left = 90, Right = -90 }
ret.PartsToRotate = { ["Receptor"] = true, ["Tap Note"] = true, ["Hold Head Inactive"] = true }
return ret`,
        // Only the top left quarter is filled, so that turns can be told apart
        'dance/Mine/_down tap note.png': await png(64, 64, 0, 0, 32, 32),
        'dance/Mine/Down Tap Note.lua': 'return Def.Sprite { Texture = NOTESKIN:GetPath("_down", "tap note"), Frame0000 = 0 }',
        'dance/Mine/Down Receptor.lua': `return Def.ActorFrame {
	Def.Sprite { Texture = "_base", Frame0000 = 0 },
	Def.Sprite { Texture = "_flash", InitCommand = NOTESKIN:GetMetricA("Overlay", "InitCommand"), PressCommand = function(self) self:diffusealpha(1) end }
}`,
        'dance/Mine/_base.png': await png(64, 64, 16, 16, 48, 48),
        'dance/Mine/_flash.png': await png(64, 64),
        'dance/Mine/metrics.ini': '[Global]\nFallbackNoteSkin=common\n[NoteDisplay]\nStopDrawingHoldBodyOffsetFromTail=0\n[Overlay]\nInitCommand=diffusealpha,0\n',
        'dance/Mine/Down Hold Body Active.png': grid(64, 32, [[[0, 255, 0]]]),
        'dance/Mine/Down Hold Bottomcap Active.png': await png(64, 32),
        ...extra
    };
}

test('the images land where Etterna draws them', async () => {
    const res = await convert(await skin());
    assert.strictEqual(res.keys, 4);
    const { v, image } = read(res);
    assert.strictEqual(v.keys, '4');
    assert.strictEqual(v.columnwidth, '64,64,64,64');
    assert.strictEqual(v.hitposition, '402');
    assert.strictEqual(v.keysundernotes, '1');
    assert.ok(Math.abs(v.columnstart * 1 + 2 * 64 - 426.67) < 0.01);
    assert.ok(res.files.every(f => /^mania\/Mine\/\w+@2x\.png$/.test(f.path)));

    for (let i = 0; i < 4; i++) {
        const note = image(`NoteImage${i}`);
        assert.strictEqual(note.width, 205); // a 64 unit lane in an @2x image
        assert.strictEqual(note.height, 205);
        // A note's bottom sits on HitPosition; the receptor's middle is at the note's middle there
        const middle = 402 - note.height / 3.2 / 2;
        const key = image(`KeyImage${i}`);
        const [top, bottom] = span(key);
        assert.ok(Math.abs((top + bottom) / 2 - (key.height - (480 - middle) * 3.2)) <= 1, `receptor ${i}: ${top}..${bottom} of ${key.height}`);
        assert.ok(alpha(key, 5, 100) < 10, 'the flash is not there at rest');
        assert.ok(alpha(image(`KeyImage${i}D`), 5, 100) > 200, 'the flash shows while pressed');
    }
    assert.strictEqual(res.notes.filter(n => /can't|no /.test(n)).join(), '');
});

test('each lane is turned from the one image, and heads are redirected to it', async () => {
    const { v, image } = read(await convert(await skin()));
    // Where the filled quarter of the down arrow ends up: clockwise turns in Etterna's degrees
    const filled = i => [[50, 50], [150, 50], [150, 150], [50, 150]].map(([x, y]) => +(alpha(image(`NoteImage${i}`), x, y) > 128)).join('');
    assert.deepStrictEqual([0, 1, 2, 3].map(filled), ['0100', '1000', '0010', '0001']); // Left Down Up Right
    for (let i = 0; i < 4; i++) assert.strictEqual(v[`noteimage${i}h`], v[`noteimage${i}`]);
    assert.strictEqual(v.noteimage0l, v.noteimage1l); // the body is not turned: one shared file
});

test('the hold ends with the cap past the tail, split between the tail and body images', async () => {
    const { image } = read(await convert(await skin()));
    const body = image('NoteImage0L'), tail = image('NoteImage0T');
    assert.strictEqual(body.height, 8192);
    assert.deepStrictEqual(pixel(body, 100, 0), [0, 255, 0, 255]);
    assert.deepStrictEqual(pixel(body, 100, 8000), [0, 255, 0, 255]);
    // No offset: the whole 32-unit cap is past the body's end, in the tail image (stored upside down)
    assert.strictEqual(tail.height, 205);
    assert.deepStrictEqual(span(tail), [102, 205]); // from the middle row, going up once osu! mirrors it

    // Stopped 32 units early (common's metrics), a 64-unit cap lies half on each side of the tail
    const files = await skin({ 'dance/Mine/Down Hold Bottomcap Active.png': await png(64, 64) });
    files['dance/Mine/metrics.ini'] = '[Global]\nFallbackNoteSkin=common\n[Overlay]\nInitCommand=diffusealpha,0\n';
    const early = read(await convert(files));
    assert.deepStrictEqual(pixel(early.image('NoteImage0L'), 100, 60), [255, 255, 255, 255]);
    assert.deepStrictEqual(pixel(early.image('NoteImage0L'), 100, 110), [0, 255, 0, 255]);
    assert.deepStrictEqual(span(early.image('NoteImage0T')), [102, 204]);
});

test('redirect files and fallback noteskins are followed, and a loop ends', async () => {
    const files = await skin({
        'dance/Child/metrics.ini': '[Global]\nFallbackNoteSkin=Mine\n',
        'dance/Child/Down Tap Note.redir': '_other\n',
        'dance/Child/_other.png': await png(64, 64, 0, 32, 64, 64)
    });
    files['dance/Mine/metrics.ini'] = '[Global]\nFallbackNoteSkin=Child\n[Overlay]\nInitCommand=diffusealpha,0\n';
    const { image } = read(await convert(files, {}, 'dance', 'Child'));
    assert.deepStrictEqual(span(image('NoteImage1')), [103, 205]); // Down: its own lower half
    assert.ok(span(image('KeyImage1'))); // the receptor comes from Mine
    await assert.rejects(convert(files, {}, 'dance', 'Nothing'), /There is no noteskin/);
});

test('a frame grid gives the chosen colour and the first frame, doubleres halves the size', async () => {
    const red = [200, 0, 0], blue = [0, 0, 200], other = [9, 9, 9];
    const files = await skin({
        'dance/Mine/_down tap note 2x8 (doubleres).png': grid(64, 64, [[red, other], [blue, other], ...Array(6).fill([other, other])])
    });
    delete files['dance/Mine/_down tap note.png'];
    files['dance/Mine/metrics.ini'] = '[NoteDisplay]\nTapNoteNoteColorTextureCoordSpacingY=0.125\n[Overlay]\nInitCommand=diffusealpha,0\n';
    for (const [colour, rgb] of [[0, red], [1, blue]]) {
        const res = await convert(files, { colour });
        const note = read(res).image('NoteImage1');
        assert.strictEqual(note.height, 103); // 64 px doubleres is half a lane wide
        assert.deepStrictEqual(pixel(note, 102, note.height >> 1), [...rgb, 255]);
        assert.strictEqual(alpha(note, 20, note.height >> 1), 0);
        assert.ok(res.notes.some(n => n.includes('first animation frame')));
    }
});

test('glow layers are left out and said', async () => {
    const res = await convert(await skin({
        'dance/Mine/Down Tap Note.lua': `return Def.ActorFrame {
	Def.Sprite { Texture = NOTESKIN:GetPath("_down", "tap note") },
	Def.Sprite { Texture = "_flash", InitCommand = function(self) self:y(5):diffuseramp():effectcolor1(color("1,1,1,0")):effectcolor2(color("1,1,1,0.3")) end }
}`
    }));
    assert.strictEqual(alpha(read(res).image('NoteImage1'), 150, 150), 0);
    assert.ok(res.notes.some(n => n.includes('glow effects')));
});

test('notes drawn by code or as models are refused, other parts are left out with a note', async () => {
    const note = lua => skin({ 'dance/Mine/Down Tap Note.lua': lua }).then(convert);
    await assert.rejects(note('local t = Def.ActorFrame{} for i = 1, 4 do t[i] = Def.Sprite { Texture = "_base" } end return t'), /code this app can't read/);
    await assert.rejects(note('return Def.Sprite { Texture = someVariable }'), /code this app can't read/);
    await assert.rejects(note('return Def.Model { Meshes = "m.txt" }'), /3D models/);
    await assert.rejects(note('return Def.Actor {}'), /no note image/);

    const res = await convert(await skin({ 'dance/Mine/Down Receptor.lua': 'return Def.Quad {}' }));
    assert.strictEqual(read(res).image('KeyImage0').width, 205);
    assert.strictEqual(span(read(res).image('KeyImage0')), null);
    assert.ok(res.notes.some(n => n.startsWith('All lanes: the receptor can\'t be read')));
});

test('a noteskin made to do harm is refused, soon', async () => {
    const files = await skin();
    await convert({ ...files, 'dance/Mine/metrics.ini': '[__proto__]\nsuggest=<img>\n[constructor]\nx=1\n[Global]\n' + ' '.repeat(50000) + '\n' });
    assert.strictEqual(run('({}).suggest'), undefined);
    await assert.rejects(convert({ ...files, 'dance/Mine/metrics.ini': ' '.repeat(70000) }), /can't read/);
    // each file loads the next one twenty times
    const chain = Object.fromEntries([...Array(8).keys()].map(i => [`dance/Mine/_c${i}.lua`,
        `return Def.ActorFrame { ${`LoadActor("_c${i + 1}"),`.repeat(20)} }`]));
    await assert.rejects(convert({ ...files, ...chain, 'dance/Mine/_c8.lua': 'return Def.Actor {}', 'dance/Mine/Down Tap Note.lua': 'return LoadActor("_c0")' }), /can't read/);
    const huge = Object.keys(files).find(f => /Down Tap Note.*png$/i.test(f));
    await assert.rejects(convert({ ...files, [huge]: await png(4000, 4000) }), /too large/);
});
