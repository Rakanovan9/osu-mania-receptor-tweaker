// Turns an Etterna noteskin into osu!mania images and a [Mania] section. Reads only, and runs no Lua:
// a noteskin's programs are read with patterns, and what those cannot tell is said instead of guessed.
// Loaded after index.html's script and etterna.js, and uses their helpers.

const OSU_LONG = 8192;  // px of hold body: about five screens before osu! starts it over

// Noteskins are downloaded from strangers, so one made to hang the app is given up on. Far above what real ones need.
const NOTESKIN_TEXT = 65536; // bytes of a .lua, .ini or .redir
const NOTESKIN_LOADS = 2000; // files loaded by files
const NOTESKIN_WORK = 5e7;   // px drawn in all
const SHEET_PX = 2 ** 25;    // px of one image file

class NoteskinError extends Error {}
const noteskinUnreadable = () => new NoteskinError('This noteskin draws its notes with code this app can\'t read.');

// ---- Lua, as text ----

const LUA_STRING = '"(?:[^"\\\\\\n]|\\\\.)*"|\'(?:[^\'\\\\\\n]|\\\\.)*\'';

const luaStrip = code => code.replace(/--\[(=*)\[[\s\S]*?\]\1\]/g, '').replace(/--.*$/gm, '');

// The index of the bracket that closes the one at `at`
function luaClose(code, at) {
    const re = new RegExp(`${LUA_STRING}|[({\\[]|[)}\\]]`, 'g');
    re.lastIndex = at;
    let depth = 0, m;
    while ((m = re.exec(code))) {
        if ('({['.includes(m[0])) depth++;
        else if (')}]'.includes(m[0]) && !--depth) return m.index;
    }
    return code.length;
}

// The code without the bodies of its functions: what is left decides which actors get built
function luaOutline(code) {
    let depth = 0, out = '', from = 0;
    for (const m of code.matchAll(new RegExp(`${LUA_STRING}|\\b(function|if|do|end)\\b`, 'g'))) {
        if (!m[1]) continue;
        if (m[1] === 'function') { if (!depth++) out += code.slice(from, m.index); }
        else if (depth && m[1] !== 'end') depth++;
        else if (depth && !--depth) from = m.index + 3;
    }
    return out + (depth ? '' : code.slice(from));
}

// `Key = value` and `["Key"] = value` of the first file that assigns a table to `name`
function luaTable(codes, name) {
    for (const code of codes) {
        const m = new RegExp(`(?<![A-Za-z])${name}\\s*=\\s*\\{`).exec(code);
        if (!m) continue;
        const open = m.index + m[0].length - 1;
        return [...code.slice(open + 1, luaClose(code, open)).matchAll(/(?:\[\s*"([^"]+)"\s*\]|\b([A-Za-z_]\w*))\s*=\s*([^,\n]+)/g)]
            .map(p => [p[1] || p[2], p[3].trim()]);
    }
    return [];
}

// What the NoteSkin.lua files (nearest first) change about which image a lane gets and how it is turned
function noteskinRules(codes) {
    const text = codes.join('\n');
    const strings = name => Object.fromEntries(luaTable(codes, name).map(([k, v]) => [k, v.match(/"[^"]*"/g)?.pop().slice(1, -1)]).filter(p => p[1]));
    const flags = name => luaTable(codes, name).filter(p => p[1].startsWith('true')).map(p => p[0]);
    const head = (text.match(/string\.find\(\s*sElement\s*,\s*"Head"\s*\)[\s\S]{0,200}?\b(?:sElement|Element)\s*=\s*"([^"]+)"/) ||
        text.match(/sElement\s*==\s*"(?:Hold|Roll) Head (?:In)?[Aa]ctive"[\s\S]*?then\s+sElement\s*=\s*"([^"]+)"/))?.[1];
    const baseRotZ = luaTable(codes, 'BaseRotZ');
    const rotate = baseRotZ.length ? baseRotZ : luaTable(codes, 'Rotate');
    return {
        buttons: strings('(?:ButtonRedirs?|RedirTable)'),
        elements: strings('ElementRedirs?'),
        head,
        blank: new Set([...flags('(?:Blank|Hide)'), ...[...text.matchAll(/\bBlank\[\s*"([^"]+)"\s*\]\s*=\s*true/g)].map(m => m[1])]),
        rotate: Object.fromEntries(rotate.map(([k, v]) => [k, parseFloat(v) || 0])),
        parts: baseRotZ.length ? null : new Set(flags('PartsToRotate')), // null: every part
        secondPlayer: luaTable(codes, '(?:ButtonRedirs?|RedirTable)').filter(p => /\band\b.*\bor\b/.test(p[1])).map(p => p[0]),
        unsure: /gsub/.test(text) || (!head && /\bs(Element|Button)\s*=\s*"/.test(text))
    };
}

// ---- finding the files, as Etterna does ----

const noteskinStem = f => f.toLowerCase().replace(/\.\w+$/, '').replace(/ \(doubleres\)| \d+x\d+/g, '');

// The file whose name starts with `prefix`, in the first folder that has one
function noteskinFind(dirs, prefix) {
    const want = prefix.toLowerCase();
    for (const { dir, files } of dirs) {
        const found = files.filter(f => f.toLowerCase().startsWith(want) && /\.\w+$/.test(f)).sort();
        if (found.length) return `${dir}/${found.find(f => noteskinStem(f) === want) || found[0]}`;
    }
    return null;
}

const noteskinPath = (skin, button, element) => noteskinFind(skin.dirs, button ? `${button} ${element}` : element) ||
    (button ? noteskinFind(skin.dirs, `Fallback ${element}`) : null);

// The noteskin's folders in search order, their merged metrics.ini and the rules of their NoteSkin.lua
async function noteskinOpen(src, game, name) {
    const list = async dir => { try { return (await src.list(dir)) || []; } catch { return []; } };
    const text = async path => {
        const b = await src.read(path);
        if (b?.length > NOTESKIN_TEXT) throw noteskinUnreadable();
        return b ? new TextDecoder().decode(b) : '';
    };
    // metrics: without a prototype, as its keys are whatever the noteskin wrote ("__proto__")
    const skin = { src, text, dirs: [], metrics: Object.create(null), images: new Map(), loads: 0, work: 0 };
    const codes = [];
    const seen = new Set();
    let standalone = false;
    // Adds one folder; returns the noteskin it falls back on
    const add = async next => {
        seen.add(next.toLowerCase());
        let dir = `${game}/${next}`, files = await list(dir);
        if (!files.length) files = await list(dir = `common/${next}`);
        if (!files.length) return '';
        skin.dirs.push({ dir, files });
        let section = '', fallback = '';
        for (const line of (await text(`${dir}/metrics.ini`)).split(/\r?\n/)) {
            const head = line.match(/^\s*\[(.+?)\]/);
            if (head) { section = head[1].toLowerCase(); continue; }
            const at = line.indexOf('='), key = line.slice(0, Math.max(0, at)).trim().toLowerCase(), value = line.slice(at + 1).trim();
            if (!key || /^[#/]/.test(key)) continue;
            (skin.metrics[section] ||= Object.create(null))[key] ??= value;
            if (section === 'global' && key === 'fallbacknoteskin') fallback = value;
        }
        const lua = files.find(f => f.toLowerCase() === 'noteskin.lua');
        if (lua && !standalone) {
            const code = luaStrip(await text(`${dir}/${lua}`));
            codes.push(code);
            // Its own Load, not one wrapped around the fallback's: the fallbacks' tables do not apply
            standalone = /\.Load\s*=|function\s+\w+\.Load\b/.test(code) && !/=\s*\w+\.Load\b/.test(code);
        }
        return fallback;
    };
    for (let next = name; next && !seen.has(next.toLowerCase()) && seen.size < 20;) next = await add(next);
    if (!skin.dirs.length || skin.dirs[0].dir.toLowerCase() !== `${game}/${name}`.toLowerCase()) throw new Error(`There is no noteskin "${name}" in NoteSkins/${game}.`);
    for (const base of ['default', 'common']) if (!seen.has(base) && !seen.has('common')) await add(base);
    skin.rules = noteskinRules(codes);
    return skin;
}

// ---- from an element to the images that draw it ----

// The commands a layer starts with and runs when its key is pressed
function luaCommands(body, metrics) {
    const out = { init: '', press: '' };
    const all = [...body.matchAll(/\b(\w+)Command\s*=/g)];
    all.forEach((m, i) => {
        const key = { Init: 'init', Press: 'press' }[m[1]];
        if (!key) return;
        let value = body.slice(m.index + m[0].length, all[i + 1]?.index);
        const ref = value.match(/^\s*NOTESKIN\s*:\s*GetMetricA\s*\(\s*"(\w+)"\s*,\s*"(\w+)"/);
        if (ref) value = metrics[ref[1].toLowerCase()]?.[ref[2].toLowerCase()] || '';
        out[key] += value + ';';
    });
    return out;
}

// The images a file puts on screen, bottom first: [{ file, frame, init, press }]
async function noteskinLayers(skin, file, ctx, depth = 0) {
    if (depth > 8 || ++skin.loads > NOTESKIN_LOADS) throw noteskinUnreadable();
    const ext = file.split('.').pop().toLowerCase();
    if (ext === 'png') return [{ file, frame: 0, init: '', press: '' }];
    const next = (path, context = ctx) => {
        if (!path) throw new NoteskinError('This noteskin asks for an image that is not there.');
        return noteskinLayers(skin, path, context, depth + 1);
    };
    if (ext === 'redir') return next(noteskinPath(skin, '', (await skin.text(file)).trim() || '?'));
    if (ext !== 'lua') throw noteskinUnreadable();

    let code = luaStrip(await skin.text(file));
    // The game's own receptor: states that follow the beat, drawn from "Go Receptor"
    if (/_Tap Lead-in Receptor|"_Tap Receptor"/.test(code)) return next(noteskinPath(skin, ctx.button, 'Go Receptor'));
    const choice = code.match(/^\s*if\s+string\.find\(\s*Var\s*"Element"\s*,\s*"(\w+)"\s*\)\s*then\b([\s\S]*?)\belse\b([\s\S]*)\bend\s*$/);
    if (choice) code = ctx.element.includes(choice[1]) ? choice[2] : choice[3];
    if (/\b(if|for|while)\b/.test(luaOutline(code))) throw noteskinUnreadable();

    const dir = file.slice(0, file.lastIndexOf('/'));
    const here = skin.dirs.filter(d => d.dir === dir);
    const target = expr => {
        const m = /^\s*(?:"([^"]*)"|NOTESKIN\s*:\s*GetPath\s*\(\s*(Var\s*"Button"|"[^"]*")\s*,\s*"([^"]*)"\s*\))/.exec(expr);
        if (!m) throw noteskinUnreadable();
        if (m[1] !== undefined) return noteskinFind(here, m[1]) || noteskinFind(skin.dirs, m[1]);
        return noteskinPath(skin, m[2].startsWith('Var') ? ctx.button : m[2].slice(1, -1), m[3]);
    };
    const layers = [];
    const add = (found, body) => {
        const frame = body.match(/\bFrame0000\s*=\s*(\d+)/) || body.match(/\bFrames\s*=\s*\{\s*\{\s*Frame\s*=\s*(\d+)/);
        const commands = luaCommands(body, skin.metrics);
        for (const l of found) {
            layers.push({ file: l.file, frame: frame ? Number(frame[1]) : l.frame, init: l.init + commands.init, press: l.press + commands.press });
        }
    };
    const block = open => [code.slice(open + 1, luaClose(code, open)), luaClose(code, open) + 1];
    const re = /\bDef\s*\.\s*(\w+)|(\bNOTESKIN\s*:\s*)?\bLoadActor\s*\(/g;
    let m, any = false;
    while ((m = re.exec(code))) {
        any = true;
        if (m[1] === 'ActorFrame' || m[1] === 'Actor') continue; // nothing drawn by itself
        if (m[1] === 'Model') throw new NoteskinError('This noteskin draws its notes as 3D models, which this app can\'t read.');
        if (m[1]) {
            if (m[1] !== 'Sprite') throw noteskinUnreadable();
            const [body, end] = block(code.indexOf('{', re.lastIndex));
            re.lastIndex = end;
            const texture = body.match(/\bTexture\s*=/);
            if (!texture) throw noteskinUnreadable();
            add(await next(target(body.slice(texture.index + texture[0].length))), body);
            continue;
        }
        const [args, end] = block(re.lastIndex - 1);
        re.lastIndex = end;
        const more = /^\s*\.\.\s*\{/.exec(code.slice(end));
        let body = '';
        if (more) [body, re.lastIndex] = block(end + more[0].length - 1);
        if (!m[2]) {
            add(await next(target(args)), body);
            continue;
        }
        const of = args.match(/^\s*(?:Var\s*"Button"|"([^"]*)")\s*,\s*"([^"]+)"/);
        if (!of) throw noteskinUnreadable();
        add((await noteskinElement(skin, of[1] ?? ctx.button, of[2], depth + 1))?.layers || [], body);
    }
    if (!any) throw noteskinUnreadable();
    return layers;
}

// What draws `element` in a lane, and how far it is turned. No layers: left blank. null: there is no file.
async function noteskinElement(skin, button, element, depth = 0) {
    const r = skin.rules;
    const turn = !r.parts || r.parts.has(element) ? r.rotate[button] || 0 : 0;
    if (r.blank.has(element)) return { layers: [], turn };
    const loaded = r.head && /Head/.test(element) ? r.head : r.elements[element] || element;
    const file = noteskinPath(skin, r.buttons[button] || button, loaded);
    return file && { layers: await noteskinLayers(skin, file, { button, element }, depth), turn };
}

// ---- pixels ----

async function noteskinImage(skin, file) {
    if (!skin.images.has(file)) {
        const bytes = await skin.src.read(file);
        let canvas;
        try { canvas = await readImage(new Blob([bytes], { type: 'image/png' })); } catch {
            throw new NoteskinError(`${file.split('/').pop()} is not a readable PNG.`);
        }
        if (canvas.width * canvas.height > SHEET_PX) throw new NoteskinError(`${file.split('/').pop()} is too large.`);
        const name = file.split('/').pop().replace(/\.png$/i, '');
        const grid = name.replace(/\(doubleres\)/i, '').match(/ (\d+)x(\d+)\s*$/);
        skin.images.set(file, {
            width: canvas.width, height: canvas.height, data: srcPixels(canvas),
            cols: Number(grid?.[1]) || 1, rows: Number(grid?.[2]) || 1,
            res: /\(doubleres\)/i.test(name) ? 0.5 : 1
        });
    }
    return skin.images.get(file);
}

// Frame n of a grid, moved down (or right) to the colour's copy. kind: 'TapNote', 'HoldHead' or null.
function noteskinFrame(skin, img, n, kind, colour) {
    const w = Math.floor(img.width / img.cols), h = Math.floor(img.height / img.rows);
    // The spacing is a share of the texture, whose sides Etterna rounds up to a power of two
    const shift = (axis, side) => {
        if (!kind) return 0;
        const v = skin.metrics.notedisplay || {};
        const spacing = parseFloat(v[`${kind}notecolortexturecoordspacing${axis}`.toLowerCase()]) || 0;
        const count = parseInt(v[`${kind}notecolorcount`.toLowerCase()], 10) || 8;
        return Math.round((colour % count) * spacing * 2 ** Math.ceil(Math.log2(side)));
    };
    const x0 = (n % img.cols) * w + shift('x', img.width);
    const y0 = (Math.floor(n / img.cols) % img.rows) * h + shift('y', img.height);
    const out = new ImageData(w, h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const at = (((y0 + y) % img.height) * img.width + (x0 + x) % img.width) * 4;
            out.data.set(img.data.subarray(at, at + 4), (y * w + x) * 4);
        }
    }
    return out;
}

// wrap: the image repeats above and below (hold bodies), else its edge rows are carried on so they do not fade
function noteskinScale(img, w, h, wrap) {
    const { width: W, height: H } = img;
    if (w === W && h === H) return img;
    const pad = Math.ceil(3 * Math.max(1, H / h)) + 1;
    const raw = new ImageData(W, H + 2 * pad);
    for (let y = 0; y < H + 2 * pad; y++) {
        const at = wrap ? (((y - pad) % H) + H) % H : Math.min(H - 1, Math.max(0, y - pad));
        raw.data.set(img.data.subarray(at * W * 4, (at + 1) * W * 4), y * W * 4);
    }
    const slice = document.createElement('canvas');
    slice.width = W;
    slice.height = H + 2 * pad;
    slice.getContext('2d').putImageData(raw, 0, 0);
    return lanczosResample(slice, pad, H, w, h);
}

// Images on top of each other, middles together. add: light is added, as Etterna's BlendMode_Add.
function noteskinStack(sprites) {
    const w = Math.max(1, ...sprites.map(s => s.img.width)), h = Math.max(1, ...sprites.map(s => s.img.height));
    const sum = new Float32Array(w * h * 4);
    for (const { img, alpha = 1, add } of sprites) {
        const left = Math.floor((w - img.width) / 2), top = Math.floor((h - img.height) / 2);
        for (let y = 0; y < img.height; y++) {
            for (let x = 0; x < img.width; x++) {
                const s = (y * img.width + x) * 4, o = ((y + top) * w + x + left) * 4;
                const a = img.data[s + 3] / 255 * Math.min(1, alpha);
                if (!a) continue;
                for (let c = 0; c < 3; c++) sum[o + c] = img.data[s + c] * a + sum[o + c] * (add ? 1 : 1 - a);
                // Added black shows nothing, so it must not cover the lane either
                const cover = add ? a * Math.max(img.data[s], img.data[s + 1], img.data[s + 2]) / 255 : a;
                sum[o + 3] = cover + sum[o + 3] * (1 - cover);
            }
        }
    }
    const out = new ImageData(w, h);
    for (let i = 0; i < sum.length; i += 4) writePremultiplied(out.data, i, sum[i], sum[i + 1], sum[i + 2], sum[i + 3]);
    return out;
}

// Turns clockwise. Quarter turns move whole pixels, so nothing is lost.
function noteskinTurn(img, degrees) {
    if (!(degrees % 360)) return img;
    const { width: W, height: H, data } = img;
    const rad = degrees * Math.PI / 180;
    const exact = v => Math.abs(v - Math.round(v)) < 1e-9 ? Math.round(v) : v;
    const cos = exact(Math.cos(rad)), sin = exact(Math.sin(rad));
    const w = Math.ceil(exact(Math.abs(W * cos) + Math.abs(H * sin)));
    const h = Math.ceil(exact(Math.abs(W * sin) + Math.abs(H * cos)));
    const out = new ImageData(w, h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const dx = x + 0.5 - w / 2, dy = y + 0.5 - h / 2;
            const sx = exact(cos * dx + sin * dy + W / 2 - 0.5), sy = exact(cos * dy - sin * dx + H / 2 - 0.5);
            const x0 = Math.floor(sx), y0 = Math.floor(sy);
            const sum = [0, 0, 0, 0];
            for (const [px, wx] of [[x0, 1 - (sx - x0)], [x0 + 1, sx - x0]]) {
                for (const [py, wy] of [[y0, 1 - (sy - y0)], [y0 + 1, sy - y0]]) {
                    if (!wx || !wy || px < 0 || py < 0 || px >= W || py >= H) continue;
                    const s = (py * W + px) * 4, a = data[s + 3] / 255 * wx * wy;
                    sum[0] += data[s] * a;
                    sum[1] += data[s + 1] * a;
                    sum[2] += data[s + 2] * a;
                    sum[3] += a;
                }
            }
            writePremultiplied(out.data, (y * w + x) * 4, ...sum);
        }
    }
    return out;
}

function noteskinFlip({ data, width, height }) {
    const out = new ImageData(width, height);
    for (let y = 0; y < height; y++) out.data.set(data.subarray(y * width * 4, (y + 1) * width * 4), (height - 1 - y) * width * 4);
    return out;
}

// Copies row `from` of img into row `to` of out, middles together
function noteskinRow(out, to, img, from) {
    const left = Math.floor((out.width - img.width) / 2);
    const x0 = Math.max(0, -left), x1 = Math.min(img.width, out.width - left);
    out.data.set(img.data.subarray((from * img.width + x0) * 4, (from * img.width + x1) * 4), (to * out.width + left + x0) * 4);
}

// A lane-wide image of the given height holding img in its middle column, its top at row `top`
function noteskinLane(width, height, img, top = 0) {
    const out = new ImageData(width, height);
    for (let y = Math.max(0, -top); y < Math.min(img.height, height - top); y++) noteskinRow(out, y + top, img, y);
    return out;
}

function noteskinShows({ data }) {
    for (let i = 3; i < data.length; i += 4) if (data[i] > 8) return true;
    return false;
}

// The colour a note reads as: its saturated pixels count most, so a white rim or a black inside does not grey it
function noteskinSwatch({ data }) {
    const sum = [0, 0, 0, 0];
    for (let i = 0; i < data.length; i += 4) {
        const max = Math.max(data[i], data[i + 1], data[i + 2]), min = Math.min(data[i], data[i + 1], data[i + 2]);
        const weight = data[i + 3] * ((max - min) ** 2 + 16);
        for (let c = 0; c < 3; c++) sum[c] += data[i + c] * weight;
        sum[3] += weight;
    }
    return sum.slice(0, 3).map(v => Math.round(v / (sum[3] || 1)));
}

// ---- the conversion ----

// src: { list: folder => [names], read: path => bytes or null }, paths relative to NoteSkins.
// hitPosition: a number, or a function of the note's height (both in skin.ini units).
// upscroll: the images are made for a skin with UpsideDown, where osu! mirrors every one of them.
// Returns { keys, files, section, notes, noteHeight, colours: [{ colour: what to pass as colour, rgb }] }.
async function noteskinToOsu(src, game, name, { columnWidth = 64, hitPosition = 402, colour = 0, upscroll = false } = {}) {
    const lanes = Object.values(ETTERNA_GAMES).find(g => g.game === game)?.lanes;
    if (!lanes) throw new Error('Only dance (4K) and kb7 (7K) noteskins can be turned into an osu! skin.');
    const keys = lanes.length;
    const skin = await noteskinOpen(src, game, name);
    const width = Math.round(columnWidth * M2X); // px of a lane in an @2x image
    const scale = width / 64;                    // px per Etterna unit: a lane is 64 units wide

    const said = new Map(); // message → lanes it applies to
    const say = (lane, text) => said.set(text, [...(said.get(text) || []), lane]);
    const general = new Set();

    // One layer at its size in the lane
    const sprite = async (layer, kind, wrap, tint = colour) => {
        const img = await noteskinImage(skin, layer.file);
        if (img.cols * img.rows > 1) general.add('osu! has one image per lane: notes use the chosen note colour (1/4 unless changed) and the first animation frame.');
        const px = side => Math.max(1, Math.round(side * img.res * scale));
        const area = img.width / img.cols * (img.height / img.rows);
        skin.work += area + area * (img.res * scale) ** 2;
        if (skin.work > NOTESKIN_WORK) throw new NoteskinError('This noteskin\'s images are too large for this app.');
        const frame = noteskinFrame(skin, img, layer.frame, kind, tint);
        return noteskinScale(frame, px(frame.width), px(frame.height), wrap);
    };
    // What the layers show at rest and with the key held
    const draw = async (lane, found, kind, tint) => {
        const rest = [], down = [];
        for (const layer of found.layers) {
            const add = /blendmode_add/i.test(layer.init + layer.press);
            const glow = /blendmode_add/i.test(layer.init) ||
                /(diffuseramp|diffuseshift|glowramp|glowshift)[\s\S]*effectcolor1\W*color\W*[\d.]+,[\d.]+,[\d.]+,0(\.0*)?(?![\d.])/i.test(layer.init);
            const hidden = /diffusealpha\W*0(\.0*)?(?![\d.])|visible\W*false/i.test(layer.init);
            const alphas = [...layer.press.matchAll(/diffusealpha\W*([\d.]+)/gi)].map(m => Number(m[1]));
            const pressed = alphas.length ? alphas.at(-1) : /visible\W*true/i.test(layer.press) ? 1 : null;
            const atRest = !glow && !hidden;
            const atPress = pressed !== 0 && !/visible\W*false/i.test(layer.press) && (pressed > 0 || atRest);
            if (glow && !(pressed > 0)) say(lane, 'glow effects (pulsing or flashing layers) are left out.');
            if (!atRest && !atPress) continue;
            const img = await sprite(layer, kind, false, tint);
            if (atRest && /(?<![a-z])(x|y|addx|addy|zoom[xy]?|zoomto|basezoom|rotationz)\W+-?\.?\d/i.test(layer.init)) {
                say(lane, 'a layer is moved or resized by code; it is drawn in the middle at its own size.');
            }
            if (atRest) rest.push({ img, add });
            if (atPress) down.push({ img, add, alpha: pressed > 0 ? pressed : 1 });
        }
        return [rest, down].map(list => list.length ? noteskinTurn(noteskinStack(list), found.turn) : null);
    };
    // Cut to the lane, saying so if something visible goes
    const fit = (lane, img, height = img.height, top = 0) => {
        const out = noteskinLane(width, height, img, top);
        for (let y = 0; y < img.height; y++) {
            for (let x = 0, left = Math.floor((width - img.width) / 2); x < img.width; x++) {
                if ((x + left < 0 || x + left >= width) && img.data[(y * img.width + x) * 4 + 3] > 64) {
                    say(lane, 'art wider than the lane is cut at its sides.');
                    return out;
                }
            }
        }
        return out;
    };
    // An element that may be missing: null with a note, never an error
    const optional = async (lane, what, fn) => {
        try {
            return await fn();
        } catch (e) {
            if (!(e instanceof NoteskinError)) throw e;
            say(lane, `the ${what} can't be read and is left out. ${e.message}`);
            return null;
        }
    };

    const safe = String(name).replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'noteskin';
    const folder = `mania/${/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(safe) ? `etterna_${safe}` : safe}`;
    const files = [], lines = [];
    // Adds an image, or finds the identical one already there; returns its name for skin.ini
    const put = (part, lane, img) => {
        const same = files.find(f => f.img.width === img.width && f.img.height === img.height && f.img.data.every((v, i) => v === img.data[i]));
        if (same) return same.path.replace(/@2x\.png$/, '');
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        canvas.getContext('2d').putImageData(img, 0, 0);
        files.push({ path: `${folder}/${part}${lane + 1}@2x.png`, canvas, img });
        return `${folder}/${part}${lane + 1}`;
    };
    const blank = height => new ImageData(width, height);
    // Art that Etterna shows the same way in both directions: mirrored here, so that osu!'s mirroring undoes it
    const upright = img => upscroll && img ? noteskinFlip(img) : img;
    let noteHeight = 0;
    const colours = [];

    for (const [i, button] of lanes.entries()) {
        // Without the note there is nothing to show, so its errors are the caller's
        const tap = await noteskinElement(skin, button, 'Tap Note');
        const [noteArt] = tap ? await draw(button, tap, 'TapNote') : [null];
        if (!noteArt || !noteskinShows(noteArt)) throw new NoteskinError(`This noteskin has no note image this app can read for ${button}.`);
        const note = fit(button, upright(noteArt));
        if (!i) {
            noteHeight = note.height / M2X;
            if (typeof hitPosition === 'function') hitPosition = hitPosition(noteHeight);
            // The colours it really has: those that look different, of the ones its metrics count
            const count = Math.min(16, parseInt(skin.metrics.notedisplay?.tapnotenotecolorcount, 10) || 8);
            for (let c = 0; c < count; c++) {
                const rgb = noteskinSwatch((await draw(button, tap, 'TapNote', c))[0]);
                if (colours.every(o => Math.max(...o.rgb.map((v, k) => Math.abs(v - rgb[k]))) > 24)) colours.push({ colour: c, rgb });
            }
        }

        const headArt = await optional(button, 'hold head', async () => {
            const e = await noteskinElement(skin, button, 'Hold Head Inactive');
            return e && (await draw(button, e, 'HoldHead'))[0];
        });
        // Not shorter than the note, so that both have their middle at the same height
        const head = headArt && noteskinShows(headArt)
            ? fit(button, upright(headArt), Math.max(headArt.height, note.height), Math.max(0, Math.floor((note.height - headArt.height) / 2)))
            : note;
        if (head === note) say(button, 'no hold head; the tap note is used.');

        // Downscroll, as osu! and Etterna show it: the tail is at the top. y counts px down from the tail's middle.
        const v = { ...skin.metrics.notedisplay, ...skin.metrics[button.toLowerCase()] };
        const flip = v.flipholdbodywhenreverse === '1';
        const bodyEnd = Math.round(-(parseFloat(v.stopdrawingholdbodyoffsetfromtail) || 0) * scale);
        const part = async (element, what, wrap) => optional(button, what, async () => {
            const e = await noteskinElement(skin, button, element);
            if (!e) say(button, `no ${what} image.`);
            if (!e?.layers.length) return null;
            const img = await sprite(e.layers[0], null, wrap);
            return noteskinShows(img) ? img : null;
        });
        let body = await part('Hold Body Active', 'hold body', true);
        let cap = await part('Hold Bottomcap Active', 'hold end cap');
        if (!body) say(button, 'holds have no visible body.');
        // In upscroll Etterna never mirrors them, so here they are mirrored for osu! to turn back
        if (flip || upscroll) [body, cap] = [body && noteskinFlip(body), cap && noteskinFlip(cap)];
        const capTop = bodyEnd - (cap?.height || 0);
        const row = (out, to, y) => {
            if (y >= bodyEnd) { if (body) noteskinRow(out, to, body, (y - bodyEnd) % body.height); }
            else if (cap && y >= capTop) noteskinRow(out, to, cap, y - capTop);
        };
        const long = blank(OSU_LONG);
        for (let y = 0; y < OSU_LONG; y++) row(long, y, y);
        if (cap) general.add('Holds longer than about five screens show their end again partway.');

        // The part of the end above the tail's middle is osu!'s tail image, which it shows upside down
        let tail = blank(head.height);
        const half = (head.height + 1) >> 1;
        for (let y = 0; y < half; y++) row(tail, y, y - half);
        const lost = cap ? Math.max(0, -half - capTop) : 0; // rows of the cap above the tail image
        if (lost && noteskinShows({ data: cap.data.subarray(0, lost * cap.width * 4) })) say(button, 'the end cap is taller than half a note and is cut.');
        const tailArt = await optional(button, 'hold tail', async () => {
            const e = await noteskinElement(skin, button, 'Hold Tail Active');
            return e && (await draw(button, e, null))[0];
        });
        if (tailArt && noteskinShows(tailArt)) {
            const own = upscroll || v.flipheadandtailwhenreverse === '1' && flip ? noteskinFlip(tailArt) : tailArt;
            const top = (head.height - own.height) >> 1;
            tail = noteskinStack([{ img: tail }, { img: fit(button, own, head.height, top) }]);
        }
        tail = noteskinFlip(tail);

        const receptor = await optional(button, 'receptor', async () => {
            const e = await noteskinElement(skin, button, 'Receptor');
            return e && draw(button, e, null);
        });
        const [up, down] = receptor || [null, null];
        // osu! puts a note's bottom on HitPosition and a key image's bottom on the bottom of the screen
        const middle = hitPosition - note.height / M2X / 2;
        const key = art => {
            if (!art) return blank(1);
            return fit(button, art, Math.max(1, Math.round((480 - middle) * M2X + art.height / 2)));
        };
        if (!up || !noteskinShows(up)) say(button, 'no receptor to show.');
        const upName = put('key', i, key(upright(up)));
        const downName = put('press', i, key(upright(down || up)));
        if (upName === downName) say(button, 'no pressed look; the unpressed receptor is used.');

        lines.push(`KeyImage${i}: ${upName}`, `KeyImage${i}D: ${downName}`, `NoteImage${i}: ${put('note', i, note)}`,
            `NoteImage${i}H: ${put('head', i, head)}`, `NoteImage${i}L: ${put('body', i, long)}`,
            `NoteImage${i}T: ${put('tail', i, tail)}`, `NoteBodyStyle${i}: 1`);
    }

    for (const button of skin.rules.secondPlayer) {
        if (lanes.includes(button)) say(button, 'the noteskin has another look for when a second player is joined; the single-player one is used.');
    }
    if (skin.rules.unsure) general.add('Its NoteSkin.lua picks images in ways this app can\'t read in full; check the result.');
    general.add('Explosions, mines, lifts, rolls, judgments and sounds are not carried over.');
    general.add('osu!\'s own stage borders and lights are hidden, and its health bar is plain white.');

    const each = (n, v) => Array(n).fill(v).join(',');
    const section = [
        '[Mania]', `Keys: ${keys}`, `ColumnStart: ${fmt((480 * 16 / 9 - keys * columnWidth) / 2)}`, `HitPosition: ${fmt(hitPosition)}`,
        `ColumnWidth: ${each(keys, fmt(columnWidth))}`, 'KeysUnderNotes: 1', 'JudgementLine: 0', `ColumnLineWidth: ${each(keys + 1, 0)}`,
        ...lanes.map((_, i) => `Colour${i + 1}: 0,0,0,255`), ...lines
    ].join('\n') + '\n';
    const notes = [...said].map(([text, who]) => {
        const list = [...new Set(who)];
        return `${list.length === keys ? 'All lanes' : list.join(', ')}: ${text}`;
    });
    return { keys, files: files.map(({ path, canvas }) => ({ path, canvas })), section, notes: [...notes, ...general], noteHeight, colours };
}
