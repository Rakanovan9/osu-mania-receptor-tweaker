// Turns the open osu!mania skin into an Etterna noteskin. Reads the skin, never writes to it.
// Loaded after index.html's script and uses its helpers.

const ETTERNA_GAMES = {
    4: { game: 'dance', lanes: ['Left', 'Down', 'Up', 'Right'] },
    7: { game: 'kb7', lanes: ['Key1', 'Key2', 'Key3', 'Key4', 'Key5', 'Key6', 'Key7'] }
};

const ETTERNA_W = 128;      // px per lane: a lane is 64 units wide and "(doubleres)" pixels count half
const ETTERNA_HALF = 1024;  // most px above / below a sprite's center: past the screen, and Etterna's 2048 texture limit

// over: osu! draws the receptors over the notes, unless the skin sets KeysUnderNotes
const etternaLua = over => `local ret = ... or {}

-- One image per lane and part: no Active / Inactive copies, rolls look like holds, lifts and fakes like taps
local OldRedir = ret.Redir
ret.Redir = function(sButton, sElement)
	sButton, sElement = OldRedir(sButton, sElement)
	-- The game's default skin has its own "Down Receptor", which would win over a fallback file
	if sElement == "Receptor" then
		return "", "Fallback Receptor"
	end${over ? `
	if sElement == "Explosion" then
		return "", "Fallback Over Receptor"
	end` : ''}
	sElement = sElement:gsub(" Active$", ""):gsub(" Inactive$", "")
	sElement = sElement:gsub("^Roll ", "Hold ")
	if sElement == "Tap Lift" or sElement == "Tap Fake" then
		sElement = "Tap Note"
	end
	return sButton, sElement
end

-- The Bottomcap is our own (the end of osu!'s body, if it has one); osu!'s hit lighting is not carried over
for _, kind in ipairs({ "Hold", "Roll" }) do
	for _, state in ipairs({ " Active", " Inactive" }) do
		ret.Blank[kind .. " Topcap" .. state] = true
	end
	ret.Blank[kind .. " Explosion"] = true
end
for _, name in ipairs({ "Tap Explosion", "Held Explosion" }) do
	ret.Blank[name .. " Bright"] = true
	ret.Blank[name .. " Dim"] = true
end

return ret
`;

const etternaReceptorLua = (press, lift, more = '') => `local sButton = Var "Button"

return Def.ActorFrame {
	Def.Sprite {
		Texture = NOTESKIN:GetPath(sButton, "Go Receptor"),
		${press} = function(self) self:visible(false) end,
		${lift} = function(self) self:visible(true) end
	},
	Def.Sprite {
		Texture = NOTESKIN:GetPath(sButton, "Pressed Receptor"),
		InitCommand = function(self) self:visible(false) end,
		${press} = function(self) self:visible(true) end,
		${lift} = function(self) self:visible(false) end
	}${more}
}
`;

// The explosion is the one layer Etterna draws after the notes that also follows a theme's column size and
// spacing (its "Ovceptor" does not). It is not told about key presses, so the normal receptor passes them on.
// shortcut: Etterna's Dark option does not hide this layer; upgrade if someone plays with it.
const etternaOverLua = (over, cover = '') => {
    const more = '\tLoadActor(NOTESKIN:GetPath(sButton, "Explosion"))' + cover;
    return over ? etternaReceptorLua('["OsuPress" .. sButton .. "MessageCommand"]', '["OsuLift" .. sButton .. "MessageCommand"]', `,\n${more}`)
        : `local sButton = Var "Button"\n\nreturn Def.ActorFrame {\n${more}\n}\n`;
};

const ETTERNA_UNDER_LUA = `local sButton = Var "Button"

-- In play the receptor is drawn by "Fallback Over Receptor.lua"; this one shows in noteskin previews
local function hide(self)
	local parent = self:GetParent()
	if parent and parent:GetName() == "ReceptorArrow" then
		self:visible(false)
	end
end

return Def.ActorFrame {
	ReverseOnCommand = hide,
	ReverseOffCommand = hide,
	PressCommand = function(self) MESSAGEMAN:Broadcast("OsuPress" .. sButton) end,
	LiftCommand = function(self) MESSAGEMAN:Broadcast("OsuLift" .. sButton) end,
	Def.Sprite {
		Texture = NOTESKIN:GetPath(sButton, "Go Receptor")
	}
}
`;

// Etterna reads a noteskin's name back as a player option: lowercased, split at spaces and commas,
// and a mod word or a speed like "2x", "c500" or "m-1" wins over a noteskin of that name.
const ETTERNA_TAKEN = new Set(('default common global instructions clearall resetspeed life lives bar battery lifetime norecover ' +
    'power-drop suddendeath death normal-drain boost brake land wave expand dwiwave boomerang drunk dizzy confusion mini tiny ' +
    'flip invert tornado tipsy bumpy beat xmode twirl roll hidden hiddenoffset sudden suddenoffset stealth blink randomvanish ' +
    'turn mirror backwards left right shuffle softshuffle supershuffle hranshuffle little wide big quick bmrize skippy mines ' +
    'attackmines echo stomp jackjs anchorjs icyworld planted floored twister holdrolls nojumps nohands noquads reverse split ' +
    'alternate cross centered noholds norolls nomines nostretch nolifts nofakes dark blind cover randomattacks noattacks ' +
    'playerautoplay holdreleases passmark overhead incoming space hallway distant skew tilt noteskin randomspeed failarcade ' +
    'failimmediate failendofsong failimmediatecontinue failatend failoff faildefault muteonerror random practicemode converge ' +
    // Noteskins that come with Etterna: extracting ours would overwrite them
    'dividebyinf dividebyzero dividebyzerohollow dividebyzero_halved dividebyzero_semihalved multiplybyzero multiplybyzerodoubleres ' +
    'subtractbyzero orbital retrobar retrobar-iidx retrobar-o2jam retrobar-razor retrobar-razor_o2').split(' '));

function etternaName(name) {
    const safe = String(name || '')
        .replace(/[^\p{L}\p{M}\p{N}_.-]+/gu, '_')
        .replace(/_*-_*/g, '-')
        .replace(/^(.{60}).*/u, '$1')
        .replace(/^[_.-]+|[_.-]+$/g, '');
    if (!safe) return 'osu-skin';
    const taken = ETTERNA_TAKEN.has(safe.toLowerCase()) ||
        /^([cm]-?([\d.]|inf|nan).*|\d+(\.\d+)?x|(con|prn|aux|nul|com\d|lpt\d)(\..*)?)$/i.test(safe);
    return taken ? `osu-${safe}` : safe;
}

// The image osu! shows for a name: the first animation frame, else the file itself, @2x before 1x.
// null if there is none; { broken: true } if the only files found cannot be decoded.
async function etternaImage(fs, name, frames) {
    const base = imageBase(name).replace(/@2x/gi, ''); // osu! ignores an "@2x" written in skin.ini
    let broken = null;
    for (const stem of frames ? [`${base}-0`, base] : [base]) {
        for (const rel of [`${stem}@2x.png`, `${stem}.png`]) {
            const e = await loadSkinFile(fs, rel);
            if (e) {
                if (e.W === 1 && e.H === 1) e.ab = null; // a 1×1 image is a deliberate blank
                return { ...e, animated: stem !== base };
            }
            if (await fs.read(rel)) broken = { broken: true };
        }
    }
    return broken;
}

// Reads the open skin; every file looked for is also watched for changes made outside the app
function watchedFs(sk) {
    const times = sk.times || new Map();
    return { read: async rel => { await stampFiles(sk.fs, times, [rel]); return sk.fs.read(rel); } };
}

function etternaCanvas(height, data) {
    const c = document.createElement('canvas');
    c.width = ETTERNA_W;
    c.height = height;
    if (data) c.getContext('2d').putImageData(data, 0, 0);
    return c;
}

function etternaFlip({ data, width, height }) {
    const row = width * 4;
    for (let y = 0; y < height >> 1; y++) {
        const top = data.slice(y * row, (y + 1) * row);
        data.copyWithin(y * row, (height - 1 - y) * row, (height - y) * row);
        data.set(top, (height - 1 - y) * row);
    }
}

// A canvas whose middle row is the sprite's center, holding the image drawn `height` px tall with its
// top `top` px below that center. Cut to the visible art, kept symmetric. flip mirrors the image itself.
function etternaPlace(img, top, height, flip) {
    if (!img || !img.ab) return etternaCanvas(2);
    if (flip) top = -(top + height);
    const k = height / img.H;
    const half = Math.min(ETTERNA_HALF, Math.max(1, Math.ceil(Math.max(-(top + img.ab.top * k), top + img.ab.bottom * k) - 1e-6)));
    const data = lanczosResample(img.canvas, (-half - top) / k, 2 * half / k, ETTERNA_W, 2 * half);
    if (flip) etternaFlip(data);
    return etternaCanvas(2 * half, data);
}

// Source rows [sy, sy+sh) resampled to a lane-wide strip `h` px tall. Rows past the slice are read from the
// image (its edge row repeated outside it), so the strip does not fade out at its ends.
function etternaRows(img, sy, sh, h) {
    const W = img.W;
    const pad = Math.ceil(3 * Math.max(1, sh / h)) + 1;
    const slice = document.createElement('canvas');
    slice.width = W;
    slice.height = sh + 2 * pad;
    const raw = new ImageData(W, sh + 2 * pad);
    const px = srcPixels(img.canvas);
    for (let y = 0; y < sh + 2 * pad; y++) {
        const at = Math.min(img.H - 1, Math.max(0, sy + y - pad)) * W * 4;
        raw.data.set(px.subarray(at, at + W * 4), y * W * 4);
    }
    slice.getContext('2d').putImageData(raw, 0, 0);
    return lanczosResample(slice, pad, sh, ETTERNA_W, h);
}

// osu! draws a hold body at its natural height: 1.6 image px (3.2 for @2x) per skin.ini unit, whatever the
// column's width. Measured in osu!stable; notes do scale with the column. k: Etterna px per image row.
const etternaRowScale = (img, px) => px / (img.tier === '2x' ? M2X : M1X);

// The row by which a tall body's end is over: at most four widths below the first visible row. From there on
// it is taken to be straight.
const etternaEndLimit = img => img.ab.top + Math.min((img.H - img.ab.top) >> 1, img.W * 4);

// Etterna repeats a body by texture wrapping, which needs a height that is a power of two
const etternaPower = px => 2 ** Math.min(10, Math.max(4, Math.round(Math.log2(px))));

// The hold body as one tile: a piece from below the end of a tall image, or a whole short one.
function etternaBody(img, k, flip, tall) {
    if (!img || !img.ab) return etternaCanvas(ETTERNA_W);
    const need = Math.max(1, Math.round(ETTERNA_W / k));
    const sy = tall ? Math.max(img.ab.top, Math.min(etternaEndLimit(img), img.H - need)) : 0;
    const sh = tall ? Math.min(need, img.H - sy) : img.H;
    const h = tall ? ETTERNA_W : etternaPower(sh * k);
    const data = etternaRows(img, sy, sh, h);
    if (flip) etternaFlip(data);
    etternaSeam(data);
    return etternaCanvas(h, data);
}

// NoteBodyStyle 0: the whole image, which Etterna stretches over the hold too (UseStretchHolds)
function etternaStretched(img, k, flip) {
    const h = etternaPower(img.H * k);
    const data = etternaRows(img, 0, img.H, h);
    if (flip) etternaFlip(data);
    return etternaCanvas(h, data);
}

// Skins often draw the hold's end at the top of a very tall body image and leave the tail blank. With
// clear rows above it ("percy" LNs) the hold looks shorter than it is. Returns how many rows are clear,
// and the row where the body turns straight.
function etternaEnd(img) {
    const { W } = img;
    const px = srcPixels(img.canvas);
    const limit = etternaEndLimit(img), straight = limit * W * 4;
    const clear = img.ab.top;
    const diff = y => {
        let sum = 0;
        for (let i = 0; i < W * 4; i++) sum += Math.abs(px[y * W * 4 + i] - px[straight + i]);
        return sum / (W * 4);
    };
    let rows = clear;
    for (let y = clear; y < limit; y++) if (diff(y) > 6) rows = y + 1;
    // The last rows of a round end hardly differ, but cutting them off leaves a notch. No further than a
    // quarter of the width: a textured body never matches.
    if (rows > clear) for (const stop = Math.min(limit, rows + (W >> 2)); rows < stop && diff(rows) > 0.25;) rows++;
    return { clear, rows };
}

// The rows between those as Etterna's Bottomcap, which it draws past the body's end. Head side first, like
// the body tile.
function etternaCap(img, { clear, rows }, h, up) {
    if (rows === clear) return etternaCanvas(2);
    const data = etternaRows(img, clear, rows - clear, h);
    etternaFlip(data);
    // Downscroll draws the cap 1 unit (2 px here) over the body: a bright line on a see-through hold. The second
    // row stays in part, as the graphics card blends rows and a clear one leaves a dark line instead.
    if (!up) for (let i = 3, row = ETTERNA_W * 4; i < row; i += 4) {
        data.data[i] = 0;
        data.data[i + row] *= (data.data[i + row] / 255) ** 3;
    }
    // Clear rows up to a power of two: the graphics card adds them anyway, but Etterna leaves noise in those,
    // which showed as a line on short holds
    return etternaCanvas(2 ** Math.ceil(Math.log2(h)), data);
}

// Blends a tile's two ends into each other, so they meet without a line when it repeats
function etternaSeam({ data, width, height }, rows = 8) {
    for (let y = 0; y < rows; y++) {
        const t = (rows - y) / (2 * rows);
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            const j = ((height - 1 - y) * width + x) * 4;
            const a = data[i + 3] / 255, b = data[j + 3] / 255;
            const top = [0, 1, 2].map(c => data[i + c] * a), end = [0, 1, 2].map(c => data[j + c] * b);
            writePremultiplied(data, i, ...top.map((v, c) => v + (end[c] - v) * t), a + (b - a) * t);
            writePremultiplied(data, j, ...end.map((v, c) => v + (top[c] - v) * t), b + (a - b) * t);
        }
    }
}

// Stands in for a hold body osu! would show but this cannot read: a plain see-through bar
function etternaBar() {
    const data = new ImageData(ETTERNA_W, ETTERNA_W);
    for (let y = 0; y < ETTERNA_W; y++) data.data.fill(160, (y * ETTERNA_W + 24) * 4, (y * ETTERNA_W + 104) * 4);
    return etternaCanvas(ETTERNA_W, data);
}

// A see-through copy, for a lane without a receptor image
function etternaFaded(canvas, alpha) {
    const src = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const data = new ImageData(canvas.width, canvas.height);
    data.data.set(src.data);
    for (let i = 3; i < data.data.length; i += 4) data.data[i] *= alpha;
    return etternaCanvas(canvas.height, data);
}

// sk: the open skin (S.skin). opts: { name, upscroll, swap23, borders }. borders: black above and below the screen, for a
// theme that draws it smaller.
async function etternaSkin(sk, keys, opts = {}) {
    const game = ETTERNA_GAMES[keys];
    if (!game) throw new Error('Only 4K and 7K can be turned into an Etterna noteskin.');
    const span = sk.ini.mania(keys);
    if (!span) throw new Error(`skin.ini has no [Mania] section for ${keys}K.`);
    const up = !!opts.upscroll;
    const swap = keys === 4 && !!opts.swap23;
    const v = sk.ini.values(span);
    // An upscroll skin: osu! mirrors its notes and keys, unless skin.ini says not to
    const turned = up && v.upsidedown === '1';
    const rec = skinReceptors(sk.ini, keys);
    const widths = rec.widths;
    const scaleWidth = parseFloat(v.widthfornoteheightscale) > 0 ? saneWidth(parseFloat(v.widthfornoteheightscale)) : Math.min(...widths);
    const hp = Math.min(480, Math.max(240, rec.hp)); // osu!'s own limits
    const kinds = defaultKeyImages(keys).map(n => n.replace('mania-key', ''));
    const general = sk.ini.sections().find(s => s[0].toLowerCase() === 'general');
    const version = (general && sk.ini.values(general.slice(1)).version) || '1.0';
    // How bodies fill a hold: 0 stretched, 1 repeated from the tail, 2 repeated from the head
    const bodyStyle = col => v[`notebodystyle${col}`] || v.notebodystyle || (parseFloat(version) < 2.5 ? '0' : '1');

    const said = new Map(); // message → lanes it applies to
    const say = (lane, text) => said.set(text, [...(said.get(text) || []), lane]);
    const cache = new Map();
    const fs = watchedFs(sk);
    const image = async (name, frames = true) => {
        const key = `${frames} ${name.toLowerCase()}`;
        if (!cache.has(key)) cache.set(key, await etternaImage(fs, name, frames));
        return cache.get(key);
    };
    const usable = e => e && !e.broken ? e : null;

    const lanes = [];
    for (let i = 0; i < keys; i++) {
        const col = swap ? [0, 2, 1, 3][i] : i;
        const lane = { button: game.lanes[i], col, unreadable: false };
        for (const [part, suffix] of [['note', ''], ['head', 'H'], ['tail', 'T'], ['body', 'L']]) {
            const def = `mania-note${kinds[col]}${suffix}`;
            const own = v[`noteimage${col}${suffix.toLowerCase()}`] || def;
            let found = await image(own);
            if (part === 'note' && !usable(found) && own !== def) found = (await image(def)) || found;
            if (found && found.broken) say(lane.button, `the ${part} image is not a readable PNG.`);
            if (part === 'body') lane.unreadable = !!(found && found.broken);
            lane[part] = usable(found);
        }
        for (const [side, all] of [['receptor', rec.cols[col].upAll], ['pressed', rec.cols[col].downAll]]) {
            let found = null;
            // A key listed twice: the last name whose file exists, as the rest of this app does
            for (let n = all.length - 1; n >= 0 && !usable(found); n--) found = (await image(all[n], false)) || found;
            if (found && found.broken) say(lane.button, `the ${side} image is not a readable PNG.`);
            lane[side] = usable(found);
        }
        lanes.push(lane);
    }

    const anyNote = lanes.find(l => l.note)?.note;
    if (!anyNote) throw new Error(`No ${keys}K note images were found in the skin folder, so there is nothing to convert (osu! would show its default notes).`);
    const anyBody = lanes.find(l => l.body)?.body;
    // osu! lines notes up by their bottom edge, Etterna by their center. One center for all lanes (the middle
    // one's) keeps the edges in line when some arrows are taller than others. In skin.ini units.
    const units = img => img.H / img.W * scaleWidth;
    const noteUnits = lanes.map(l => units(l.note || anyNote)).sort((a, b) => a - b)[keys >> 1];
    const over = v.keysundernotes !== '1';
    const stage = await image(v.stagebottom || 'mania-stage-bottom');
    const stageImg = usable(stage);
    const noCover = up || v.upsidedown === '1';
    let cover = null, coverNote = null;
    if (stage && stage.broken) coverNote = 'The lane cover (stage-bottom image) is not a readable PNG.';
    else if (stageImg && stageImg.ab) {
        if (noCover) coverNote = 'The lane cover (stage-bottom image) is not carried over for upscroll.';
        else {
            const scale = coverScale(stageImg.tier);
            cover = { canvas: stageImg.canvas, w: stageImg.W / scale, h: stageImg.H / scale };
            if (stageImg.animated) coverNote = 'The lane cover (stage-bottom image) is animated: only the first frame is used.';
        }
    }

    const out = lanes.map(l => {
        const name = l.button;
        if (!l.note) say(name, 'no note image; another lane\'s note is used.');
        const note = l.note || anyNote;
        if (!l.head) say(name, 'no hold head image; the note is used.');
        const head = l.head || note;
        if (!l.tail) say(name, 'no hold tail image; the hold head is used.');
        const tail = l.tail || head;
        const body = l.body || (l.unreadable ? null : anyBody);
        if (!l.body) say(name, body ? 'no hold body image; another lane\'s body is used.' : 'no hold body image; a plain bar stands in.');
        for (const e of new Set([note, head, tail, body])) if (e && e.animated) say(name, 'animated images: only the first frame is used.');

        const flags = part => v[`noteflipwhenupsidedown${l.col}${part}`] ?? v.noteflipwhenupsidedown;
        const px = ETTERNA_W / widths[l.col]; // px per skin.ini unit
        const tall = img => units(img) * px;
        const noteH = noteUnits * px;
        // Notes are hit with their bottom edge on HitPosition (top edge in upscroll), heads and tails too
        const mirrored = part => turned && flags(part) !== '0';
        const place = (img, flip) => etternaPlace(img, up ? -noteH / 2 : noteH / 2 - tall(img), tall(img), flip);
        // osu! shows the tail mirrored in downscroll; the body is mirrored for Etterna's head-to-tail texture
        const flipTail = !up || flags('t') === '0';
        const flipBody = !up || flags('l') !== '0';
        // The body starts at the head's center and is as long as the hold, so it stops half a head (not half a
        // tail) above the tail's bottom edge. How far that is from the note's center, in Etterna units.
        const middle = (tall(head) - noteH) / 4;
        const offset = units => Math.max(-480, Math.min(480, Math.round(units)));

        const style = bodyStyle(l.col);
        const stretched = !!(body && body.ab) && style === '0';
        const long = !!(body && body.ab) && !stretched && body.H > body.W * 2;
        const k = body ? etternaRowScale(body, px) : 1;
        const end = long && style !== '2' && flipBody ? etternaEnd(body) : { clear: 0, rows: 0 };
        // Etterna downscroll hides a hold's body and cap while the hold is shorter than what the end takes
        // up, so an end that fades over more than a lane is squeezed into one.
        const endPx = Math.round((end.rows - end.clear) * k);
        const capPx = end.rows > end.clear ? Math.min(ETTERNA_W, Math.max(1, endPx)) : 0;
        const cap = etternaCap(body, end, capPx, up);
        const hidden = (end.clear * k + capPx) / 2;
        if (end.clear) say(name, 'percy hold body: holds look shorter by its clear rows, as in osu!.');
        if (endPx > capPx) say(name, 'the hold\'s end fades over more than one lane; it is squeezed into one.');

        const center = hp - noteH / px / 2; // where a note's center is when hit, from the top of the screen
        const key = (img, part) => {
            const h = img.H / (img.tier === '2x' ? M2X : M1X);
            const flip = v[`keyflipwhenupsidedown${l.col}${part}`] ?? v.keyflipwhenupsidedown;
            return turned ? etternaPlace(img, (center - 480) * px, h * px, flip !== '0') : etternaPlace(img, (480 - h - center) * px, h * px);
        };
        const noteCanvas = place(note, mirrored(''));
        let receptor, pressed;
        if (l.receptor) {
            receptor = key(l.receptor, '');
            if (!l.receptor.ab) say(name, 'the receptor image is blank, so the lane shows no receptor (some skins draw it on the stage instead).');
            if (l.pressed) pressed = key(l.pressed, 'd');
            else {
                say(name, 'no pressed receptor image; the unpressed one is used.');
                pressed = receptor;
            }
        } else {
            say(name, 'no receptor image; a faded note stands in.');
            receptor = etternaFaded(noteCanvas, 0.35);
            pressed = l.pressed ? key(l.pressed, 'd') : etternaFaded(noteCanvas, 0.7);
        }
        return {
            button: name,
            note: noteCanvas,
            head: place(head, mirrored('h')),
            body: stretched ? etternaStretched(body, k, flipBody) : body ? etternaBody(body, k, flipBody, long) : etternaBar(),
            tail: place(tail, flipTail),
            cap,
            receptor,
            pressed,
            // Where the body starts and stops, in Etterna units from the head's / tail's center toward the tail
            headOffset: offset(middle),
            tailOffset: offset(middle - hidden),
            noteH: noteH / ETTERNA_W, // in lanes
            stretched
        };
    });

    const name = etternaName(opts.name);
    const dir = `NoteSkins/${game.game}/${name}/`;
    let metrics = '[Global]\nFallbackNoteSkin=common\n\n[NoteDisplay]\nStartDrawingHoldBodyOffsetFromHead=0\n' +
        'StopDrawingHoldBodyOffsetFromTail=0\nFlipHeadAndTailWhenReverse=1\nFlipHoldBodyWhenReverse=1\n';
    for (const l of out) {
        if (l.headOffset || l.tailOffset || l.stretched) {
            metrics += `\n[${l.button}]\nStartDrawingHoldBodyOffsetFromHead=${l.headOffset}\nStopDrawingHoldBodyOffsetFromTail=${l.tailOffset}\n` +
                (l.stretched ? 'UseStretchHolds=1\n' : '');
        }
    }
    const avg = list => list.reduce((a, b) => a + b, 0) / list.length;
    const r3 = x => Math.round(x * 1000) / 1000 || 0;
    const z = Math.round(100 * avg(widths) / 64) / 100;
    const coverLua = cover ? (() => {
        const gap = avg(iniNumbers(v.columnspacing, keys - 1, 0).map(g => Math.min(2000, Math.max(-2000, g))));
        const center = hp - noteUnits / 2;
        return `,\n\tDef.Sprite {\n\t\tCondition = sButton == "${game.lanes[keys - 1]}",\n` +
            `\t\tTexture = NOTESKIN:GetPath("Fallback", "Cover"),\n` +
            `\t\tInitCommand = function(self) self:zoomto(${r3(cover.w / z)}, ${r3(cover.h / z)}):xy(${r3(-((keys - 1) / 2 * (64 * z + gap)) / z)}, ${r3((480 - cover.h / 2 - center) / z)}) end\n\t}`;
    })() : '';
    // Notes come from past the edge of a screen drawn smaller. Only in play: the song list shows this layer too.
    const hit = up ? 480 - hp + noteUnits / 2 : hp - noteUnits / 2; // the receptors' center, from the top of the screen
    const bordersLua = !opts.borders ? '' : [-hit / z - 5000, (480 - hit) / z + 5000].map(y => `,\n\tDef.Quad {\n` +
        `\t\tCondition = sButton == "${game.lanes[keys - 1]}" and (Var "LoadingScreen" or ""):find("Gameplay") ~= nil and small,\n` +
        `\t\tInitCommand = function(self) self:zoomto(10000, 10000):y(${r3(y)}):diffuse(color("0,0,0,1")) end\n\t}`).join('');
    // Profiles share a noteskin, and one can play it small while another does not
    const smallLua = !opts.borders ? '' : `local config = playerConfig and playerConfig:get_data() or {}\n` +
        `local small = (((config.GameplaySizes or {})["${keys}K"] or {}).ScreenZoom or 1) < 1\n`;
    const extra = coverLua + bordersLua;
    const files = [
        { path: `${dir}metrics.ini`, text: metrics },
        { path: `${dir}NoteSkin.lua`, text: etternaLua(over || !!extra) },
        { path: `${dir}Fallback Receptor.lua`, text: over ? ETTERNA_UNDER_LUA : etternaReceptorLua('PressCommand', 'LiftCommand') }
    ];
    if (over || extra) files.push({ path: `${dir}Fallback Over Receptor.lua`, text: smallLua + etternaOverLua(over, extra) });
    if (cover) files.push({ path: `${dir}Fallback Cover.png`, canvas: cover.canvas });
    for (const l of out) {
        for (const [element, part] of [['Tap Note', 'note'], ['Hold Head', 'head'], ['Hold Body', 'body'], ['Hold Tail', 'tail'], ['Hold Bottomcap', 'cap'],
            ['Go Receptor', 'receptor'], ['Pressed Receptor', 'pressed']]) {
            files.push({ path: `${dir}${l.button} ${element} (doubleres).png`, canvas: l[part] });
        }
    }

    const notes = [...said].map(([text, who]) => {
        const list = [...new Set(who)];
        return `${list.length === keys ? 'All lanes' : list.join(', ')}: ${text}`;
    });
    if (swap) notes.push('Down shows osu!\'s lane 3 and Up shows lane 2.');
    if (up && !turned) notes.push('Hold bodies and tails are drawn for upscroll. Notes and receptors are not mirrored.');
    if (coverNote) notes.push(coverNote);
    notes.push('Mines use Etterna\'s own.');

    return { game: game.game, name, files, notes, lanes: out, over, cover };
}

// The name is only in the paths, so changing it needs no new build
function etternaRename(result, name) {
    result.name = etternaName(name);
    for (const f of result.files) f.path = ['NoteSkins', result.game, result.name, f.path.split('/').pop()].join('/');
}

async function etternaZip(result) {
    const zip = new JSZip();
    for (const f of result.files) zip.file(f.path, f.canvas ? await canvasBytes(f.canvas) : f.text);
    return zip.generateAsync({ type: 'blob' });
}
