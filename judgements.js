// Converts judgement images between an osu!mania skin (six files) and an Etterna "1x6" sheet. Writes nothing.
// Loaded after etterna.js and uses its helpers and index.html's.

// In Etterna's row order (Marvelous, Perfect, Great, Good, Bad, Miss)
const JUDGEMENTS = ['300g', '300', '200', '100', '50', '0'];
const JUDGEMENT_MAX = 2048; // Etterna shrinks larger textures

function judgementCanvas(data) {
    const c = document.createElement('canvas');
    c.width = data.width;
    c.height = data.height;
    c.getContext('2d').putImageData(data, 0, 0);
    return c;
}

// The image for a judgement: for an animation, its first frame that is not blank
async function judgementImage(fs, name) {
    const first = await etternaImage(fs, name, true);
    if (!first || !first.animated || first.ab) return first;
    const base = imageBase(name).replace(/@2x/gi, '');
    for (let n = 1; ; n++) {
        const frame = await etternaImage(fs, `${base}-${n}`, false);
        if (!frame) return first;
        if (frame.ab) return { ...frame, animated: true };
    }
}

// Where the sheet of a skin of that name goes in Etterna's folder
function judgementPath(name) {
    const safe = etternaName(String(name || '').replace(/doubleres/gi, '')); // a hint Etterna reads in file names
    return `Assets/Judgments/${safe} 1x6 (Doubleres).png`;
}

// The image without its clear margins, cut evenly so its centre stays: many are mostly margin, which would
// shrink the preview's strip of six to nothing
function judgementPreview(img) {
    const { canvas, W, H, ab } = img;
    const units = 1 / (img.tier === '2x' ? M2X : M1X);
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    if (ab) {
        const left = Math.floor(Math.min(ab.left, W - ab.right)), top = Math.floor(Math.min(ab.top, H - ab.bottom));
        c.width = W - 2 * left;
        c.height = H - 2 * top;
        c.getContext('2d').drawImage(canvas, -left, -top);
    }
    return { canvas: c, units };
}

// sk: { fs, ini } of the open skin. opts: { name }. preview: per judgement { canvas, units: osu! units per px },
// null where the skin has no readable image.
async function judgementsToEtterna({ fs, ini }, keys, { name } = {}) {
    const span = ini.mania(keys);
    const v = span ? ini.values(span) : {};
    const notes = [];

    const images = [], preview = [];
    for (const j of JUDGEMENTS) {
        const def = `mania-hit${j}`;
        const img = await judgementImage(fs, v[`hit${j}`] || def);
        if (!img) notes.push(`${def}: no image found; left blank.`);
        else if (img.broken) notes.push(`${def}: not a readable PNG; left blank.`);
        else if (!img.ab) notes.push(`${def}: blank in the skin (usually to hide it); kept blank.`);
        else if (img.animated) notes.push(`${def}: animated; one frame is used.`);
        images.push(img && !img.broken && img.ab ? img : null);
        preview.push(img && !img.broken ? judgementPreview(img) : null);
    }

    // Sheet px per image px: 2 per osu! unit
    const rate = img => 2 / (img.tier === '2x' ? M2X : M1X);
    // Half the cell: the smallest, symmetric about the centre, that holds every image's ink
    let halfW = 1, halfH = 1;
    for (const img of images.filter(Boolean)) {
        const { ab, W, H } = img, k = rate(img);
        halfW = Math.max(halfW, Math.ceil(Math.max(W / 2 - ab.left, ab.right - W / 2) * k - 1e-6));
        halfH = Math.max(halfH, Math.ceil(Math.max(H / 2 - ab.top, ab.bottom - H / 2) * k - 1e-6));
    }
    const shrink = Math.min(1, JUDGEMENT_MAX / 2 / halfW, Math.floor(JUDGEMENT_MAX / 12) / halfH);
    if (shrink < 1) {
        halfW = Math.max(1, Math.ceil(halfW * shrink - 1e-6));
        halfH = Math.max(1, Math.ceil(halfH * shrink - 1e-6));
        notes.push(`The sheet would be over ${JUDGEMENT_MAX} px, so all judgements are scaled down to ${Math.round(shrink * 100)}%.`);
    }

    const cw = 2 * halfW, ch = 2 * halfH;
    const sheet = new ImageData(cw, 6 * ch);
    images.forEach((img, row) => {
        if (!img) return;
        const k = rate(img) * shrink;
        const w = Math.max(1, Math.round(img.W * k)), h = Math.max(1, Math.round(img.H * k));
        const { data } = lanczosResample(img.canvas, 0, img.H, w, h);
        // The whole image centred in its cell, as osu! centres it; what sticks out is clear
        const left = Math.round((cw - w) / 2), top = Math.round((ch - h) / 2);
        const from = Math.max(0, -left), to = Math.min(w, cw - left);
        for (let y = Math.max(0, -top); y < Math.min(h, ch - top); y++) {
            sheet.data.set(data.subarray((y * w + from) * 4, (y * w + to) * 4), ((row * ch + top + y) * cw + left + from) * 4);
        }
    });

    return { path: judgementPath(name), canvas: judgementCanvas(sheet), preview, notes };
}

// bytes and file name of an Etterna judgement sheet
async function judgementsToOsu(bytes, fileName) {
    const stem = String(fileName).split(/[\\/]/).pop().replace(/\.png$/i, '');
    const layout = [...stem.matchAll(/ (\d+)x(\d+)(?=[. ]|$)/g)].pop();
    const size = layout ? `${+layout[1]}x${+layout[2]}` : 'no size';
    if (size !== '1x6' && size !== '2x6') {
        throw new Error(`Only 1x6 and 2x6 judgement sheets can be converted; "${stem}" has ${size === 'no size' ? 'no layout in its name' : `a ${size} layout`}.`);
    }
    let sheet;
    try {
        sheet = await readImage(new Blob([bytes], { type: 'image/png' }));
    } catch {
        throw new Error(`"${stem}" is not a readable PNG.`);
    }

    const cw = Math.floor(sheet.width / +layout[1]), ch = Math.floor(sheet.height / 6);
    if (!cw || !ch) throw new Error(`"${stem}" is too small for a ${size} sheet.`);
    const k = M2X / (/\(doubleres\)/i.test(stem) ? 2 : 1); // @2x px per sheet px
    if (sheet.width * sheet.height > SHEET_PX || Math.max(cw, ch) * k > JUDGEMENT_MAX) throw new Error(`"${stem}" is too large.`);
    const px = srcPixels(sheet);
    const files = JUDGEMENTS.map((j, row) => {
        const cell = new ImageData(cw, ch); // the left column of a 2x6
        for (let y = 0; y < ch; y++) {
            const at = (row * ch + y) * sheet.width * 4;
            cell.data.set(px.subarray(at, at + cw * 4), y * cw * 4);
        }
        const h = Math.max(1, Math.round(ch * k));
        const data = lanczosResample(judgementCanvas(cell), 0, ch, Math.max(1, Math.round(cw * k)), h);
        return { path: `mania-hit${j}@2x.png`, canvas: judgementCanvas(data) };
    });
    const notes = size === '2x6' ? ['2x6 sheet: osu! has one image per judgement, so the left (early) column is used.'] : [];
    return { files, notes };
}

// The files among a skin folder's that would hide the new images (or are replaced by them):
// to be backed up and removed before the new ones are written
function judgementLeftovers(names) {
    return names.filter(n => /^mania-hit(300g|300|200|100|50|0)(-\d+)?(@2x)?\.png$/i.test(n));
}
