'use strict';
// Shrinks an osu!mania skin to look like a smaller resolution inside a black letterbox frame.
// Loaded after index.html's script and game-settings.js; uses their SkinIni, iniNumbers, saneWidth,
// INI_DEFAULTS, OSU_MANIA_DEFAULTS, roundTo, imageBase and canvasBytes.

function shrinkOsuNum(val, fallback) {
    const n = parseFloat(val);
    return Number.isFinite(n) ? n : fallback;
}

function shrinkOsuPlan({ ini, keys, screenW, screenH, targetW, targetH, osuSpeed }) {
    if (!Number.isFinite(screenW) || screenW <= 0 || !Number.isFinite(screenH) || screenH <= 0) {
        throw new Error('Screen resolution must be positive numbers.');
    }
    if (!Number.isFinite(targetW) || targetW <= 0 || !Number.isFinite(targetH) || targetH < 240) {
        throw new Error('Target resolution must have positive width and height >= 240.');
    }
    if (targetW > screenW || targetH >= screenH) {
        throw new Error('Target resolution must fit inside the screen with smaller height.');
    }

    const zoom = targetH / screenH;
    const fullW = 480 * (screenW / screenH);
    const innerH = 480 * zoom;
    const innerW = innerH * (targetW / targetH);
    const marginY = (480 - innerH) / 2;
    const marginX = (fullW - innerW) / 2;

    const span = ini.mania(keys);
    const v = span ? ini.values(span) : Object.create(null);

    const oldWidths = iniNumbers(v.columnwidth, keys, INI_DEFAULTS.ColumnWidth).map(saneWidth);
    const oldGaps = iniNumbers(v.columnspacing, Math.max(0, keys - 1), 0);
    const oldStart = shrinkOsuNum(v.columnstart, OSU_MANIA_DEFAULTS.ColumnStart);
    const oldHp = Math.min(480, Math.max(240, shrinkOsuNum(v.hitposition, INI_DEFAULTS.HitPosition)));
    const oldScore = shrinkOsuNum(v.scoreposition, OSU_MANIA_DEFAULTS.ScorePosition);
    const oldCombo = shrinkOsuNum(v.comboposition, OSU_MANIA_DEFAULTS.ComboPosition);
    const rawLight = parseFloat(v.lightposition);
    const oldLight = Number.isFinite(rawLight) ? rawLight : null;

    const widths = oldWidths.map(w => roundTo(saneWidth(w * zoom), 2));
    const gaps = oldGaps.map(g => roundTo(Math.max(0, g * zoom), 2));
    const columnStart = roundTo(marginX + oldStart * zoom, 2);

    // osu! rejects decimal values for HitPosition, ScorePosition, ComboPosition and LightPosition.
    const hitPosition = Math.min(480, Math.max(240, Math.round(marginY + oldHp * zoom)));
    const scorePosition = Math.min(480, Math.max(0, Math.round(marginY + oldScore * zoom)));
    const comboPosition = Math.min(480, Math.max(0, Math.round(marginY + oldCombo * zoom)));
    const lightPosition = oldLight !== null
        ? Math.min(480, Math.max(0, Math.round(marginY + oldLight * zoom)))
        : null;

    let columnLineWidth = null;
    if (v.columnlinewidth !== undefined && String(v.columnlinewidth).trim() !== '') {
        const parts = String(v.columnlinewidth).split(',').map(s => parseFloat(s)).filter(Number.isFinite);
        if (parts.length) {
            columnLineWidth = parts.map(w => (w === 0 ? 0 : roundTo(Math.max(0, w * zoom), 2)));
        }
    }

    const speedNum = Number(osuSpeed);
    const suggestedSpeed = speedNum > 0 ? Math.max(1, Math.round(speedNum * zoom)) : null;

    const stageWidth = widths.reduce((a, b) => a + b, 0) + gaps.reduce((a, b) => a + b, 0);
    const stageCenterX = columnStart + stageWidth / 2;

    return {
        zoom,
        fullW,
        innerW,
        innerH,
        marginX,
        marginY,
        oldWidths,
        oldGaps,
        oldHp,
        widths,
        gaps,
        columnStart,
        hitPosition,
        scorePosition,
        comboPosition,
        lightPosition,
        columnLineWidth,
        stageWidth,
        stageCenterX,
        suggestedSpeed
    };
}

function shrinkStageBottom(plan, { scale = 1, existing = null, existingScale = scale } = {}) {
    const halfW = Math.ceil(Math.max(plan.stageCenterX, plan.fullW - plan.stageCenterX)) + 2;
    const w = Math.max(1, Math.round(2 * halfW * scale));
    const h = Math.max(1, Math.round(480 * scale));

    const leftScreen = halfW - plan.stageCenterX;
    const holeX = Math.round((leftScreen + plan.marginX) * scale);
    const holeY = Math.round(plan.marginY * scale);
    const holeW = Math.round(plan.innerW * scale);
    const holeH = Math.round(plan.innerH * scale);

    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');

    if (existing && existing.width > 0 && existing.height > 0) {
        const ratio = (scale / (existingScale || scale)) * plan.zoom;
        const drawW = Math.max(1, Math.round(existing.width * ratio));
        const drawH = Math.max(1, Math.round(existing.height * ratio));
        const drawX = Math.round((w - drawW) / 2);
        const drawY = holeY + holeH - drawH;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(existing, drawX, drawY, drawW, drawH);
    }

    // Write the opaque black border directly via pixel data so edges are crisp with no bleed
    // and behavior is deterministic across browser and Node canvas stubs.
    const img = ctx.getImageData(0, 0, w, h);
    const data = img.data;
    const x0 = Math.max(0, Math.min(w, holeX));
    const y0 = Math.max(0, Math.min(h, holeY));
    const x1 = Math.max(x0, Math.min(w, holeX + holeW));
    const y1 = Math.max(y0, Math.min(h, holeY + holeH));

    for (let y = 0; y < h; y++) {
        const row = y * w * 4;
        if (y < y0 || y >= y1) {
            for (let x = 0; x < w; x++) {
                const i = row + x * 4;
                data[i] = 0;
                data[i + 1] = 0;
                data[i + 2] = 0;
                data[i + 3] = 255;
            }
        } else {
            for (let x = 0; x < x0; x++) {
                const i = row + x * 4;
                data[i] = 0;
                data[i + 1] = 0;
                data[i + 2] = 0;
                data[i + 3] = 255;
            }
            for (let x = x1; x < w; x++) {
                const i = row + x * 4;
                data[i] = 0;
                data[i + 1] = 0;
                data[i + 2] = 0;
                data[i + 3] = 255;
            }
        }
    }
    ctx.putImageData(img, 0, 0);
    return c;
}

function shrinkReceptorImage(img, { oldCw, oldHp, newCw, newHp, scale = 1 }) {
    const M = 1.6 * scale;
    const oldPad = Math.max(0, Math.round((480 - oldHp) * M));
    const artH = Math.max(1, img.height - oldPad);
    const newW = Math.max(1, Math.round(newCw * M));
    const newArtH = Math.max(1, Math.round(artH * (newCw / oldCw)));
    const newPad = Math.max(0, Math.round((480 - newHp) * M));

    const out = document.createElement('canvas');
    out.width = newW;
    out.height = newArtH + newPad;
    const ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, img.width, artH, 0, 0, newW, newArtH);
    return out;
}

async function shrinkOsuSkin({ skin, keys, newName, screenW, screenH, targetW, targetH, osuSpeed, readImg }) {
    const read = readImg || (async () => null);
    const rec = skin.rec || skinReceptors(skin.ini, keys);
    const plan = shrinkOsuPlan({ ini: skin.ini, keys, screenW, screenH, targetW, targetH, osuSpeed });

    const outIni = new SkinIni(skin.ini.bytes().slice());
    if (newName !== undefined && newName !== null && String(newName) !== '') {
        const general = outIni.sections().find(s => s[0].toLowerCase() === 'general');
        if (general) {
            outIni.set([general[1], general[2]], 'Name', newName);
        } else {
            const eol = outIni.eol();
            outIni.lines.unshift(`[General]${eol}`, `Name: ${utf8Bin(String(newName))}${eol}`, eol);
        }
    }

    let span = outIni.maniaOrAdd(keys);
    const oldV = outIni.values(span);
    span = outIni.set(span, 'ColumnWidth', plan.widths.join(','));
    span = outIni.set(span, 'ColumnStart', plan.columnStart);
    span = outIni.set(span, 'HitPosition', plan.hitPosition);
    span = outIni.set(span, 'ScorePosition', plan.scorePosition);
    span = outIni.set(span, 'ComboPosition', plan.comboPosition);
    if (plan.lightPosition !== null) {
        span = outIni.set(span, 'LightPosition', plan.lightPosition);
    }
    if (plan.oldGaps.some(g => g > 0)) {
        span = outIni.set(span, 'ColumnSpacing', plan.gaps.join(','));
    }
    if (plan.columnLineWidth !== null) {
        span = outIni.set(span, 'ColumnLineWidth', plan.columnLineWidth.join(','));
    }

    const stageBottomStem = `mania-stage-bottom-${keys}k-small`;
    span = outIni.set(span, 'StageBottom', stageBottomStem);

    const files = [];

    // Existing StageBottom (e.g. a lane cover), if the skin specifies one
    let ex1x = null;
    let ex2x = null;
    if (oldV.stagebottom) {
        const sbBase = imageBase(oldV.stagebottom).replace(/@2x/gi, '');
        if (sbBase) {
            ex1x = await read(sbBase, false);
            ex2x = await read(sbBase, true);
        }
    }
    files.push({
        path: `${stageBottomStem}.png`,
        canvas: shrinkStageBottom(plan, {
            scale: 1,
            existing: ex1x?.canvas || ex2x?.canvas || null,
            existingScale: ex1x ? 1 : 2
        })
    });
    files.push({
        path: `${stageBottomStem}@2x.png`,
        canvas: shrinkStageBottom(plan, {
            scale: 2,
            existing: ex2x?.canvas || ex1x?.canvas || null,
            existingScale: ex2x ? 2 : 1
        })
    });

    // Rebuild unique KeyImage{i} and KeyImage{i}D files (1x and @2x)
    const srcCache = new Map();
    const getSrc = async (base, is2x) => {
        const key = `${base.toLowerCase()}|${is2x ? 2 : 1}`;
        if (!srcCache.has(key)) srcCache.set(key, await read(base, is2x));
        return srcCache.get(key);
    };

    const usedSource = new Map(); // lowerSourceBase -> [{ oldCw, newCw, base }]
    const writtenPaths = new Set();

    for (let c = 0; c < rec.cols.length; c++) {
        const col = rec.cols[c];
        const oldCw = plan.oldWidths[c];
        const newCw = plan.widths[c];

        for (const [state, iniKey] of [['up', `KeyImage${c}`], ['down', `KeyImage${c}D`]]) {
            const candidates = (state === 'up' ? col.upAll : col.downAll) || [state === 'up' ? col.up : col.down];
            let chosenBase = null;
            let found1x = null;
            let found2x = null;
            for (let i = candidates.length - 1; i >= 0; i--) {
                const base = candidates[i];
                if (!base) continue;
                const [r1, r2] = await Promise.all([getSrc(base, false), getSrc(base, true)]);
                if (r1 || r2) {
                    chosenBase = base;
                    found1x = r1;
                    found2x = r2;
                    break;
                }
            }
            if (!chosenBase) continue;

            const srcKey = chosenBase.toLowerCase();
            let entries = usedSource.get(srcKey);
            if (!entries) {
                entries = [];
                usedSource.set(srcKey, entries);
            }

            const existingEntry = entries.find(e => e.oldCw === oldCw && e.newCw === newCw);
            let outBase = chosenBase;
            let split = false;
            if (existingEntry) {
                if (existingEntry.base !== chosenBase) {
                    span = outIni.set(span, iniKey, existingEntry.base);
                }
                continue;
            }
            if (entries.length > 0) {
                outBase = `${chosenBase}-k${keys}c${c}`;
                span = outIni.set(span, iniKey, outBase);
                split = true;
            }
            entries.push({ oldCw, newCw, base: outBase });

            for (const [is2x, found] of [[false, found1x], [true, found2x]]) {
                if (!found || !found.canvas) continue;
                const outPath = split
                    ? `${outBase}${is2x ? '@2x' : ''}.png`
                    : (found.relPath || `${chosenBase}${is2x ? '@2x' : ''}.png`);
                const pathKey = outPath.toLowerCase();
                if (writtenPaths.has(pathKey)) continue;
                writtenPaths.add(pathKey);
                files.push({
                    path: outPath,
                    canvas: shrinkReceptorImage(found.canvas, {
                        oldCw,
                        oldHp: plan.oldHp,
                        newCw,
                        newHp: plan.hitPosition,
                        scale: is2x ? 2 : 1
                    })
                });
            }
        }
    }

    const iniBytes = outIni.bytes();
    const overrides = [{ path: 'skin.ini', bytes: iniBytes }];
    for (const f of files) {
        overrides.push({ path: f.path, bytes: await canvasBytes(f.canvas) });
    }

    return { plan, iniBytes, files, overrides };
}
