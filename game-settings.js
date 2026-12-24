// The maths between osu!mania's settings and Etterna's (Rebirth theme), both ways. No page or file access.
// Loaded after index.html's script and uses its iniNumbers, saneWidth and INI_DEFAULTS.

// osu!'s values when skin.ini leaves them out (besides INI_DEFAULTS)
const OSU_MANIA_DEFAULTS = { ColumnStart: 136, ScorePosition: 300, ComboPosition: 111 };

// .NET key name (osu!'s .cfg) → Etterna's name in Save/Keymaps.ini, without "Key_". The first name of a key wins
// on the way back.
const ETTERNA_KEY_NAMES = {
    OemComma: 'comma', OemPeriod: 'period', OemQuestion: '/', OemSemicolon: ';', OemQuotes: "'", OemOpenBrackets: '[',
    OemCloseBrackets: ']', OemMinus: '-', OemPlus: '=', OemTilde: '`', OemPipe: 'backslash', Space: 'space',
    Up: 'up', Down: 'down', Left: 'left', Right: 'right',
    LeftShift: 'left shift', RightShift: 'right shift', LeftControl: 'left ctrl', RightControl: 'right ctrl',
    LeftAlt: 'left alt', RightAlt: 'right alt',
    Divide: 'KP /', Multiply: 'KP *', Subtract: 'KP -', Add: 'KP +', Decimal: 'KP .',
    Enter: 'enter', Tab: 'tab', Back: 'backspace', CapsLock: 'caps lock', Insert: 'insert', Delete: 'delete',
    Home: 'home', End: 'end', PageUp: 'pgup', PageDown: 'pgdn',
    // other names .NET has for the same keys
    Oem1: ';', Oem2: '/', Oem3: '`', Oem4: '[', Oem5: 'backslash', Oem6: ']', Oem7: "'",
    LShiftKey: 'left shift', RShiftKey: 'right shift', LControlKey: 'left ctrl', RControlKey: 'right ctrl',
    LMenu: 'left alt', RMenu: 'right alt', Return: 'enter', Prior: 'pgup', Next: 'pgdn',
    ...Object.fromEntries([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(c => [c, c.toLowerCase()])),
    ...Object.fromEntries([...'0123456789'].flatMap(d => [[`D${d}`, d], [`NumPad${d}`, `KP ${d}`]]))
};

const roundTo = (v, decimals = 2) => Math.round(v * 10 ** decimals) / 10 ** decimals;

// Rebirth's combo number ends this far above ComboY; it grows with the number. half: half a digit's height. Measured.
const comboLift = half => 0.5 + half / 7.385;

// ini: a [Mania] section as SkinIni.values() gives it. noteHeight, comboInk (combo digit height, or null) and
// comboBottom (from the middle of the digit's image to the end of its art) in skin.ini units. osu: { ManiaSpeed, Width, Height, keys: "Z C OemComma OemQuestion" }, strings or numbers.
// receptorSize: the size Etterna will draw at, for the speed, if the returned ReceptorSize is not applied.
// Returns { values: what etterna_install takes (without NoteSkin and Judgment), notes }.
function toEtternaSettings({ ini, noteHeight, comboInk = null, comboBottom, upscroll = false, osu = {}, receptorSize }, keys) {
    const notes = [];
    const num = (name, def) => {
        const n = parseFloat(ini[name.toLowerCase()]);
        return Number.isFinite(n) ? n : def;
    };
    const sum = list => list.reduce((a, b) => a + b, 0);
    const widths = iniNumbers(ini.columnwidth, keys, INI_DEFAULTS.ColumnWidth).map(saneWidth);
    const spacing = iniNumbers(ini.columnspacing, keys - 1, 0);
    const size = Math.round(100 * sum(widths) / keys / 64);
    const z = size / 100;
    const gap = sum(spacing) / spacing.length;
    if (new Set(widths).size > 1 || new Set(spacing).size > 1) notes.push('Etterna has one lane width and gap; the average of the columns is used.');

    const width = Number(osu.Width), height = Number(osu.Height);
    const sized = width > 0 && height > 0;
    if (!sized) notes.push('osu!\'s resolution is not known; 16:9 is assumed and Etterna\'s is left as it is.');
    const aspect = sized ? width / height : 16 / 9;

    const hp = Math.min(480, Math.max(240, num('HitPosition', INI_DEFAULTS.HitPosition))); // osu!'s own limits
    // Rebirth's columns sit half a gap to the left when there is an even number of them
    const centre = num('ColumnStart', OSU_MANIA_DEFAULTS.ColumnStart) + (sum(widths) + sum(spacing)) / 2 - 240 * aspect; // from the screen's
    const half = comboInk == null ? 7 : comboInk / 2;
    const values = {
        keyCount: keys,
        ReceptorSize: size,
        ComboLabel: false,
        NoteFieldX: roundTo(centre + (keys % 2 ? 0 : gap / 2)),
        // positive is down, and the theme does not scale it by the receptor size
        NoteFieldY: roundTo(upscroll ? 480 - hp + noteHeight / 2 - 76 : hp - noteHeight / 2 - 404),
        NoteFieldSpacing: roundTo(gap / z, 3),
        JudgmentX: roundTo(centre), // osu! keeps both over the lanes
        JudgmentY: roundTo(num('ScorePosition', OSU_MANIA_DEFAULTS.ScorePosition) - 240),
        ComboX: roundTo(24 + centre),
        ComboY: roundTo(num('ComboPosition', OSU_MANIA_DEFAULTS.ComboPosition) - 240 + (comboBottom ?? half) + comboLift(half)),
        Reverse: !upscroll
    };
    if (comboInk != null) values.ComboZoom = roundTo((comboInk / 14.77 + 0.1) / 1.25, 3);
    if (sized) Object.assign(values, { DisplayWidth: width, DisplayHeight: height });

    const speed = Number(osu.ManiaSpeed);
    if (speed > 0) values.CMod = Math.round(35 * speed * 60 / (64 * (receptorSize ? receptorSize / 100 : z)));
    else notes.push('osu!\'s scroll speed is not known; Etterna\'s is left as it is.');

    const names = String(osu.keys || '').split(' ').filter(Boolean);
    if (names.length === keys) {
        values.Keys = names.map(n => Object.hasOwn(ETTERNA_KEY_NAMES, n) ? ETTERNA_KEY_NAMES[n] : null);
        const unknown = names.filter((n, i) => !values.Keys[i]);
        if (unknown.length) notes.push(`Set these keys in Etterna yourself: ${unknown.join(', ')}.`);
    } else notes.push(`osu!'s ${keys}K keys are not known; Etterna's are left as they are.`);

    return { values, notes };
}

// The other way. v: one key mode's values from etterna_info(). Returns { values: { ini, upscroll, osu }, notes }:
// ini is for skin.ini; osu is only for showing, the app never writes osu!'s settings file.
function toOsuSettings(v, noteHeight, keys) {
    const notes = [];
    const z = v.ReceptorSize / 100;
    const width = 64 * z;
    const gap = (v.NoteFieldSpacing || 0) * z;
    const aspect = v.DisplayAspectRatio || v.DisplayWidth / v.DisplayHeight || 16 / 9;
    const upscroll = v.Reverse === false;
    const half = v.ComboZoom === undefined ? 7 : Math.max(0, v.ComboZoom * 1.25 - 0.1) * 14.77 / 2;

    const ini = {};
    const put = (name, value, count = 1) => {
        if (Number.isFinite(value)) ini[name] = Array(count).fill(roundTo(value)).join(',');
    };
    put('ColumnWidth', width, keys);
    put('ColumnStart', v.NoteFieldX + 240 * aspect - (keys % 2 ? 0 : gap / 2) - (keys * width + (keys - 1) * gap) / 2);
    put('HitPosition', upscroll ? 480 + noteHeight / 2 - 76 - v.NoteFieldY : v.NoteFieldY + 404 + noteHeight / 2);
    put('ColumnSpacing', gap, keys - 1);
    put('ScorePosition', v.JudgmentY + 240);
    put('ComboPosition', v.ComboY + 240 - half - comboLift(half));

    const osu = {};
    if (v.DisplayWidth && v.DisplayHeight) Object.assign(osu, { Width: v.DisplayWidth, Height: v.DisplayHeight });
    if (v.CMod && z) osu.ManiaSpeed = Math.round(v.CMod * 64 * z / (35 * 60));
    else if (v.XMod || v.MMod) notes.push('XMod and MMod speeds depend on the song, so there is no osu! speed for them.');
    if (v.Keys) {
        // reversed, so that the first name of a key wins
        const back = Object.fromEntries(Object.entries(ETTERNA_KEY_NAMES).reverse().map(([net, ett]) => [ett, net]));
        if (v.Keys.every(k => Object.hasOwn(back, k))) osu.keys = v.Keys.map(k => back[k]).join(' ');
        else notes.push('Some of Etterna\'s keys have no osu! name; set the keys in osu! yourself.');
    }
    return { values: { ini, upscroll, osu }, notes };
}
