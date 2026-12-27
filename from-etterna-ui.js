// The "Etterna → osu!" side of the Etterna tab: pick one of Etterna's noteskins, see it in both games, save it as an
// osu! skin. The conversions are in from-etterna.js, judgements.js and game-settings.js.
'use strict';

// This side's own state. keys: null until 4K / 7K is picked here. picked: noteskin per key mode. id: the latest build.
// sheet: the converted judgement images ({ of: Etterna's path, files, notes } or { of, error }).
const FE = { keys: null, picked: {}, colour: 0, judge: true, place: true, id: 0, key: '', result: null, error: '', colours: null, sheet: null };

const feKeys = () => FE.keys || (S.skin?.keys === 7 ? 7 : 4);

// What the screen is about, from Etterna's settings and the choices made here
function feJob() {
    const info = S.et.info, keys = feKeys(), game = ETTERNA_GAMES[keys].game;
    const v = info.values?.[keys] || {};
    const names = info.noteskins?.[game] || [];
    const want = (FE.picked[keys] || v.NoteSkin || '').toLowerCase();
    const name = names.find(n => n.toLowerCase() === want) || names[0] || '';
    const known = ['ReceptorSize', 'NoteFieldX', 'NoteFieldY'].every(k => Number.isFinite(v[k]));
    return { folder: info.folder, keys, game, v, names, name, known, place: known && FE.place, upscroll: v.Reverse === false, judgement: v.Judgment || '' };
}

// Etterna's settings as osu!'s. osu! ignores positions with decimals; HitPosition also has limits
function fePlace({ v, keys }, noteHeight) {
    const { values, notes } = toOsuSettings(v, noteHeight, keys);
    for (const name of ['HitPosition', 'ScorePosition', 'ComboPosition'])
        if (values.ini[name]) values.ini[name] = String(Math.round(+values.ini[name]));
    if (values.ini.HitPosition) values.ini.HitPosition = String(Math.min(480, Math.max(240, +values.ini.HitPosition)));
    return { ...values, notes };
}
const feWidth = job => saneWidth(parseFloat(fePlace(job, 64).ini.ColumnWidth));

// Converts again even if nothing was picked anew: the files may have changed meanwhile
const feForget = () => { FE.key = ''; };

// The converter's result with its skin.ini: each of Etterna's values replaces the converter's line
function feSkin(job, made) {
    const ini = new SkinIni(new TextEncoder().encode(`[General]\nName: ${job.name}\nVersion: 2.5\n\n${made.section}`));
    let span = ini.mania(made.keys);
    const more = {
        ...(job.place ? fePlace(job, made.noteHeight).ini : {}),
        ...(job.upscroll ? { UpsideDown: 1, KeyFlipWhenUpsideDown: 1, NoteFlipWhenUpsideDown: 1 } : {})
    };
    for (const [k, v] of Object.entries(more)) span = ini.set(span, k, v);
    return { ...made, ini, values: ini.values(span), name: job.name, upscroll: job.upscroll };
}

// Reads and converts the chosen noteskin and the judgement sheet. A slower, older build that finishes after a newer
// one is ignored.
async function buildFromEtterna(key, job) {
    const id = ++FE.id;
    Object.assign(FE, { key, result: null, error: '' });
    const api = window.pywebview.api;
    const read = async rel => {
        const b64 = await api.etterna_read(rel);
        return b64 ? binBytes(atob(b64)) : null;
    };
    const said = e => e && e.message ? e.message : String(e);
    let result = null, error = '', sheet = null;
    if (job.judgement) {
        try {
            const bytes = await read(job.judgement);
            if (!bytes) throw new Error('Etterna’s judgement image could not be read.');
            sheet = { of: job.judgement, ...await judgementsToOsu(bytes, job.judgement) };
            sheet.shown = feTrim(sheet.files);
        } catch (e) {
            sheet = { of: job.judgement, error: said(e) };
        }
    }
    try {
        const src = {
            list: async dir => (await api.etterna_list(`NoteSkins/${dir}`)).files,
            read: path => read(`NoteSkins/${path}`)
        };
        const made = await noteskinToOsu(src, job.game, job.name, {
            columnWidth: job.place ? feWidth(job) : 64,
            hitPosition: job.place ? h => +fePlace(job, h).ini.HitPosition : 402,
            colour: FE.colour, upscroll: job.upscroll
        });
        result = feSkin(job, made);
    } catch (e) {
        error = said(e);
    }
    if (id !== FE.id) return;
    Object.assign(FE, { result, error, sheet });
    if (result) FE.colours = { of: `${job.keys} ${job.name}`, list: result.colours };
    update();
}

// A judgement's cell is mostly clear around the art: cut equally from all six, so that the preview's strip shows
// them large while their sizes still compare
function feTrim(files) {
    let w = 1, h = 1;
    for (const { canvas } of files) {
        const b = scanAlphaBounds(canvas);
        if (!b) continue;
        w = Math.max(w, canvas.width - 2 * b.left, 2 * b.right - canvas.width);
        h = Math.max(h, canvas.height - 2 * b.top, 2 * b.bottom - canvas.height);
    }
    return files.map(({ canvas }) => {
        const out = document.createElement('canvas');
        out.width = w;
        out.height = h;
        out.getContext('2d').drawImage(canvas, (w - canvas.width) / 2, (h - canvas.height) / 2);
        return out;
    });
}

// What osu! would draw around the lanes from its default skin, unless the skin has its own: saved as a clear pixel.
const FE_BLANK = ['mania-stage-left', 'mania-stage-right', 'mania-stage-bottom', 'mania-stage-light', 'mania-stage-hint',
    'mania-warningarrow', 'lightingN', 'lightingL', 'comboburst-mania', 'scorebar-bg'];

// The health bar: a plain white strip. osu! stands it up beside the lanes at 0.7 of its size and cuts it as health drops.
function feHealth() {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1280, height: 20 });
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return { path: 'scorebar-colour@2x.png', canvas };
}

function setFromEtterna({ name, ...choice }) {
    if (name !== undefined) FE.picked[feKeys()] = name;
    if (name !== undefined || choice.keys) FE.colour = 0;
    Object.assign(FE, choice);
    update();
}

function feColourName([r, g, b]) {
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    if (d < 40) return max > 200 ? 'White' : max < 60 ? 'Black' : 'Grey';
    const hue = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
    const names = [[15, 'Red'], [45, 'Orange'], [70, 'Yellow'], [165, 'Green'], [200, 'Cyan'], [255, 'Blue'], [290, 'Purple'], [345, 'Pink']];
    return names.find(([to]) => hue < to)?.[1] || 'Red';
}

// An Etterna key name (without "Key_") as it reads on a keyboard
const feKeyName = k => ({ comma: ',', period: '.', backslash: '\\' })[k] ||
    (k.length === 1 ? k.toUpperCase() : k.replace(/(^| )[a-z]/g, m => m.toUpperCase()));

function renderFromEtterna() {
    const found = !!S.et.info?.found;
    show('etFrom', found);
    if (!found) {
        show('etBox', false);
        show('bar', false);
        setHtml($('etMsg'), '');
        return;
    }
    const job = feJob();
    const { keys, v, name } = job;
    // Everything the images and skin.ini are made from
    const key = JSON.stringify([job.folder, keys, name, FE.colour, job.place, v]);
    if (!name) {
        FE.id++; // a build still running is for another key mode
        Object.assign(FE, { key: '', result: null, error: `Etterna has no ${keys}K noteskins.` });
    } else if (key !== FE.key) buildFromEtterna(key, job);
    const { result, error } = FE;

    $('etFromFolder').textContent = job.folder;
    [4, 7].forEach(k => $(`etKeys${k}`).setAttribute('aria-pressed', k === keys));
    const select = $('selEtSkin');
    setHtml(select, job.names.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join(''));
    select.value = name;
    select.disabled = !name;

    const colours = FE.colours?.of === `${keys} ${name}` && !error ? FE.colours.list : [];
    show('etColour', colours.length > 1);
    setHtml($('etSwatches'), colours.map(({ colour, rgb }, i) =>
        `<input type="radio" name="etColour" value="${colour}" data-focus="etColour${colour}" style="--c: rgb(${rgb})"` +
        ` aria-label="${feColourName(rgb)}, colour ${i + 1} of ${colours.length}" title="${feColourName(rgb)}">`).join(''));
    // set apart from the markup, so that arrowing through them does not rebuild the focused one
    $('etSwatches').querySelectorAll('input').forEach(input => { input.checked = +input.value === FE.colour; });

    const sheet = FE.sheet?.of === job.judgement ? FE.sheet : null;
    const judge = !!job.judgement && !sheet?.error;
    $('chkEtJudge').checked = judge && FE.judge;
    $('chkEtJudge').disabled = !judge;
    $('hintEtJudge').textContent = !job.judgement ? 'Etterna’s judgement set isn’t known' : sheet?.error || 'The set you use in Etterna';

    // The note's height follows its width, so the hint does not wait for a conversion with Etterna's values
    const tall = result ? result.noteHeight / parseFloat(result.values.columnwidth) : 1;
    const theirs = fePlace(job, feWidth(job) * tall);
    $('chkEtPlace').checked = job.place;
    $('chkEtPlace').disabled = !job.known;
    $('hintEtPlace').textContent = job.known
        ? `ColumnWidth ${fmt(parseFloat(theirs.ini.ColumnWidth))}, HitPosition ${theirs.ini.HitPosition}`
        : 'Etterna’s values aren’t known; standard ones are used';

    const { osu } = theirs;
    const yours = [
        osu.ManiaSpeed && `Scroll speed ${osu.ManiaSpeed}`,
        osu.Width && `Screen size ${osu.Width}×${osu.Height}`,
        v.Keys?.length === keys && v.Keys.every(Boolean) && `Keys ${v.Keys.map(feKeyName).join(' ')}`
    ].filter(Boolean);
    show('etYours', yours.length);
    setHtml($('etYoursList'), yours.map(t => `<p>${escapeHtml(t)}</p>`).join(''));

    // Left out: what the colour choice already says, and the line every conversion has
    const notes = [
        ...(result?.notes || []).filter(n => !/^(osu! has one image per lane|Explosions, mines)/.test(n)),
        ...(judge && FE.judge && sheet?.notes || []), ...theirs.notes, ...(S.et.info.problem ? [S.et.info.problem] : [])
    ];
    show('etFromGood', notes.length);
    setHtml($('etFromNotes'), notes.map(n => `<p>${escapeHtml(n)}</p>`).join(''));

    show('etBox', !!result);
    setHtml($('etMsg'), result ? '' : `<p class="muted" role="status">${escapeHtml(error || 'Reading the noteskin…')}</p>`);

    show('bar', !!name && !onStart());
    show('apply', false);
    setHtml($('confirm'), '');
    $('barNote').className = 'err';
    setHtml($('barNote'), '');
    barSay(`Save “${name}” as a new osu! skin for ${keys}K`, 'Open the .osk file and osu! adds it. Your other skins are not changed.');
    setHtml($('barActions'), `<button class="btn primary"${result ? '' : ' disabled'} onclick="saveOsk()">Save osu! skin</button>`);
    if (result) drawFromEtterna();
}

// The .osk: a ZIP with skin.ini, the noteskin's images and the judgements. osu! uses "@2x" images only on screens
// 800 px tall or more, so each gets a half-size one too.
async function feOsk(result, judgements) {
    const zip = new JSZip();
    zip.file('skin.ini', result.ini.bytes());
    const blank = await canvasBytes(Object.assign(document.createElement('canvas'), { width: 1, height: 1 }));
    for (const name of FE_BLANK) zip.file(`${name}.png`, blank);
    for (const { path, canvas } of [...result.files, ...judgements, feHealth()]) {
        const half = document.createElement('canvas');
        half.width = Math.max(1, Math.round(canvas.width / 2));
        half.height = Math.max(1, Math.round(canvas.height / 2));
        half.getContext('2d').drawImage(canvas, 0, 0, half.width, half.height);
        zip.file(path, await canvasBytes(canvas));
        zip.file(path.replace('@2x.png', '.png'), await canvasBytes(half));
    }
    return zip.generateAsync({ type: 'blob' });
}

async function saveOsk() {
    const result = FE.result;
    if (!result || FE.saving) return;
    FE.saving = true; // no second Save dialog
    const sheet = $('chkEtJudge').checked && FE.sheet?.of === feJob().judgement ? FE.sheet.files : [];
    const name = `${result.name}.osk`;
    try {
        if (await downloadBlob(await feOsk(result, sheet), name)) showToast(`Saved ${name}`);
    } catch (e) {
        showToast(`Could not save the skin: ${e && e.message ? e.message : e}`);
    } finally {
        FE.saving = false;
    }
}

// Etterna (left) and osu!mania (right). Both are drawn from the converted images, as osu! draws them: the
// conversion keeps Etterna's look, so only the judgements and the HitPosition line differ.
function drawFromEtterna() {
    const r = FE.result;
    if (!r || !S.et.info?.found) return;
    const v = r.values, keys = r.keys;
    const widths = iniNumbers(v.columnwidth, keys, INI_DEFAULTS.ColumnWidth).map(saneWidth);
    const gaps = iniNumbers(v.columnspacing, keys - 1, 0);
    const pitch = widths.map((w, i) => w + (gaps[i] || 0)); // gaps[keys - 1] is not a gap
    pitch[keys - 1] = widths[keys - 1];
    const total = pitch.reduce((a, b) => a + b, 0);
    const f = fieldLayout($('cvEtterna'), [total, total], 480, JUDGE_STRIP);
    const { ctx, unit, Y } = f;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const image = key => r.files.find(x => x.path === `${v[key]}@2x.png`).canvas;
    const hp = parseFloat(v.hitposition);
    const noteTall = image('noteimage0').height / M2X;
    const middle = hp - noteTall / 2; // where a note's middle is when hit
    const lane = widths[0];
    const noteY = middle - 1.9 * lane, headY = middle - 2.9 * lane, tailY = Math.max(lane * 0.6, headY - 2.6 * lane);

    const art = FE.sheet?.of === feJob().judgement && FE.sheet.shown;
    const judgements = on => JUDGEMENTS.map((_, i) => on && art ? { canvas: art[i], units: 1 / M2X } : null);
    const at = { judge: parseFloat(v.scoreposition) || OSU_MANIA_DEFAULTS.ScorePosition,
        combo: parseFloat(v.comboposition) || OSU_MANIA_DEFAULTS.ComboPosition, ink: 16 };

    ['Etterna', 'osu!mania'].forEach((title, side) => {
        const x = f.lefts[side];
        const xs = pitch.map((_, i) => x + pitch.slice(0, i).reduce((a, b) => a + b, 0) * unit);
        drawField(f, x, pitch.map(w => w * unit), title, side ? '#fff' : '#a4a4b0');
        ctx.save();
        ctx.beginPath(); // tall receptor images (covers) stay inside the field
        ctx.rect(x, Y(f.top), total * unit, Y(480) - Y(f.top));
        ctx.clip();
        if (r.upscroll) { // UpsideDown: osu! mirrors the whole stage
            ctx.translate(0, Y(f.top) + Y(480));
            ctx.scale(1, -1);
        }
        // An image one lane wide with its middle at y; flip: upside down, as osu! shows a tail
        const stamp = (canvas, i, y, flip) => {
            const w = widths[i] * unit, h = canvas.height / M2X * unit;
            ctx.save();
            ctx.translate(xs[i] + w / 2, Y(y));
            if (flip) ctx.scale(1, -1);
            ctx.drawImage(canvas, -w / 2, -h / 2, w, h);
            ctx.restore();
        };
        widths.forEach((w, i) => {
            const c = image(`keyimage${i}`), h = c.height / M2X * unit;
            ctx.drawImage(c, xs[i], Y(480) - h, w * unit, h);
        });
        stamp(image('noteimage0'), 0, noteY);
        const last = keys - 1;
        const body = image(`noteimage${last}l`), long = Math.min(headY - tailY, body.height / M2X);
        ctx.drawImage(body, 0, 0, body.width, long * M2X, xs[last], Y(tailY), widths[last] * unit, long * unit);
        stamp(image(`noteimage${last}t`), last, tailY, true);
        stamp(image(`noteimage${last}h`), last, headY);
        if (side) drawHitLine(f, x, total * unit, hp);
        ctx.restore();
        drawJudges(f, x, total * unit, judgements(!side || $('chkEtJudge').checked), at);
    });
}

$('selEtSkin').addEventListener('change', e => setFromEtterna({ name: e.target.value }));
$('etSwatches').addEventListener('change', e => setFromEtterna({ colour: +e.target.value }));
$('chkEtJudge').addEventListener('change', e => setFromEtterna({ judge: e.target.checked }));
$('chkEtPlace').addEventListener('change', e => setFromEtterna({ place: e.target.checked }));
