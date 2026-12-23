// The skin library: finds osu!'s Skins folder, lists its skins on the start screen and in the top bar's menu.
// Loaded after index.html's own script and shares its scope, like etterna.js.

// state: 'looking' (not read yet), 'list', 'none' (no folder)
const LIB = { state: 'looking', skins: [], folder: '', current: null, menu: false, wasStart: false, turn: 0 };
// The start screen and the menu have the same search and list. active: the highlighted skin's name
const PICKERS = Object.fromEntries(['start', 'menu'].map(id => [id, { id, active: null, hits: [] }]));

const NO_SKINS = 'No skins in that folder. Choose the Skins folder inside your osu! folder.';
const skinDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

// pywebview's api arrives only after the page has loaded
const libApi = () => window.pywebview?.api?.skins_info ? window.pywebview.api : null;

// The skin osu! uses first, then newest first
function sortSkins(skins, current) {
    const inUse = s => s.name.toLowerCase() === current?.toLowerCase();
    return skins.slice().sort((a, b) => inUse(b) - inUse(a) || b.time - a.time);
}

const filterSkins = (skins, query) => skins.filter(s => s.name.toLowerCase().includes(query.trim().toLowerCase()));

// info: skins_info() of desktop/app.py
function setLib({ found, skins, folder, current }) {
    Object.assign(LIB, { state: found ? 'list' : 'none', folder, current, skins: sortSkins(skins, current) });
    renderSkins();
}

// The old list stays up until the new one arrives; only the latest read counts
async function refreshSkins() {
    const api = libApi();
    if (!api) return; // pywebviewready brings us back
    const turn = ++LIB.turn;
    try {
        const info = await api.skins_info();
        if (turn === LIB.turn) setLib(info);
    } catch {
        if (turn === LIB.turn && LIB.state === 'looking') setLib({ found: false, skins: [], folder: null, current: null });
    }
}

async function chooseFolder() {
    let info;
    try {
        info = await window.pywebview.api.choose_skins_folder();
    } catch {
        return showToast('Could not open the folder.');
    }
    if (info === false) return showToast(NO_SKINS);
    if (!info) return;
    LIB.turn++;
    setLib(info);
}

function openListed(skin) {
    closeMenu(true);
    if (S.skin?.busy) return showToast('Wait for the save to finish.');
    return openFS(async () => {
        const picked = await window.pywebview.api.open_skin(skin.name);
        if (picked) return bridgeFS(picked);
        noSkinIni();
        refreshSkins();
    });
}

// Highlights the picker's active row without rebuilding the list
function markRow(p) {
    const i = p.hits.findIndex(s => s.name === p.active);
    $(`${p.id}List`).querySelectorAll('[role="option"]').forEach((row, n) => row.setAttribute('aria-selected', n === i));
    if (i < 0) $(`${p.id}Search`).removeAttribute('aria-activedescendant');
    else $(`${p.id}Search`).setAttribute('aria-activedescendant', `${p.id}Opt${i}`);
}

function paintPicker(p) {
    const input = $(`${p.id}Search`);
    const query = input.value.trim();
    p.hits = filterSkins(LIB.skins, query);
    input.placeholder = `Search ${LIB.skins.length} skin${LIB.skins.length === 1 ? '' : 's'}`;
    setHtml($(`${p.id}List`), p.hits.map((s, i) => {
        const name = escapeHtml(s.name);
        const inUse = s.name.toLowerCase() === LIB.current?.toLowerCase();
        // shortcut: a skin from another place with a listed name gets its ✓ too; compare folders if that matters
        const open = p.id === 'menu' && S.skin?.name === s.name;
        return `<button type="button" role="option" tabindex="-1" class="skinrow${inUse ? ' inuse' : ''}" id="${p.id}Opt${i}" data-i="${i}" title="${name}"${open ? ' aria-current="true"' : ''}>` +
            `<span>${name}</span><small>${inUse ? 'In use in osu!' : s.time ? skinDate.format(s.time) : ''}</small></button>`;
    }).join(''));
    show(`${p.id}None`, !p.hits.length);
    show(`${p.id}Clear`, !!query);
    const none = p.hits.length ? '' : query ? `No skin matches “${query}”.` : 'No skins in this folder.';
    if ($(`${p.id}NoneText`).textContent !== none) $(`${p.id}NoneText`).textContent = none; // live region
    markRow(p);
}

function paintCard() {
    const { state } = LIB;
    show('libNone', state === 'none');
    show('libMain', state !== 'none');
    show('libFolder', state === 'list');
    $('libPath').textContent = `\u200E${LIB.folder}\u200E`; // the marks keep "(2)" at its end in place
    $('libPath').title = LIB.folder;
    show('libLooking', state === 'looking');
    show('startPick', state === 'list');
    if (state === 'list') paintPicker(PICKERS.start);
}

function paintMenu() {
    const { state } = LIB;
    show('menuPick', state === 'list');
    show('menuLooking', state === 'looking');
    show('menuChoose', state === 'none');
    show('menuBackups', !!S.skin);
    show('menuCloseSkin', !!S.skin);
    if (state === 'list') paintPicker(PICKERS.menu);
}

// Called by renderShell on every update
function renderSkins() {
    const start = onStart();
    const entered = start && !LIB.wasStart;
    LIB.wasStart = start;
    if (entered) {
        $('startSearch').value = '';
        PICKERS.start.active = null;
        refreshSkins();
    }
    if (start && !S.skin) closeMenu(); // its button is hidden there
    if (start) paintCard();
    if (LIB.menu) paintMenu();
}

function openMenu() {
    LIB.menu = true;
    $('menuSearch').value = '';
    PICKERS.menu.active = null;
    show('skinMenu', true);
    $('btnSkin').setAttribute('aria-expanded', 'true');
    paintMenu();
    (LIB.state === 'list' ? $('menuSearch') : $('menuOther')).focus();
    refreshSkins();
}

function closeMenu(refocus) {
    if (!LIB.menu) return;
    LIB.menu = false;
    show('skinMenu', false);
    $('btnSkin').setAttribute('aria-expanded', 'false');
    if (refocus) $('btnSkin').focus();
}

const toggleMenu = () => LIB.menu ? closeMenu(true) : openMenu();

function menuCloseSkin() {
    closeMenu();
    if (S.skin?.busy) return showToast('Wait for the save to finish.');
    closeSkin();
    (onStart() ? $('startSearch') : $('btnSkin')).focus();
}

Object.values(PICKERS).forEach(p => {
    const input = $(`${p.id}Search`);
    const list = $(`${p.id}List`);
    const rowOf = e => p.hits[e.target.closest('[data-i]')?.dataset.i];
    input.addEventListener('input', () => {
        p.active = null;
        paintPicker(p);
    });
    input.addEventListener('keydown', e => {
        if (e.isComposing) return; // Enter and arrows belong to the input method
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        const n = p.hits.length;
        const at = p.hits.findIndex(s => s.name === p.active);
        if (step && n) {
            e.preventDefault();
            const i = at < 0 ? (step > 0 ? 0 : n - 1) : (at + step + n) % n;
            p.active = p.hits[i].name;
            markRow(p);
            $(`${p.id}Opt${i}`).scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const skin = p.hits[at] || (n === 1 && p.hits[0]);
            if (skin && !e.repeat) openListed(skin);
        } else if (e.key === 'Escape' && p.id === 'start') {
            e.preventDefault();
            input.value = p.active = '';
            paintPicker(p);
        }
    });
    list.addEventListener('mousedown', e => e.preventDefault()); // focus stays in the search
    list.addEventListener('mousemove', e => {
        const skin = rowOf(e);
        if (!skin || skin.name === p.active) return;
        p.active = skin.name;
        markRow(p);
    });
    list.addEventListener('click', e => {
        const skin = rowOf(e);
        if (skin) openListed(skin);
    });
    $(`${p.id}Clear`).addEventListener('click', () => {
        input.value = '';
        paintPicker(p);
        input.focus();
    });
});

$('skinPop').addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !LIB.menu) return;
    e.preventDefault();
    closeMenu(true);
});
// Tabbing out closes it too
$('skinPop').addEventListener('focusout', e => { if (e.relatedTarget && !$('skinPop').contains(e.relatedTarget)) closeMenu(); });
document.addEventListener('click', e => { if (LIB.menu && !e.composedPath().includes($('skinPop'))) closeMenu(); });

window.addEventListener('pywebviewready', refreshSkins);
if (!window.chrome?.webview) $('libLooking').textContent = 'This page only works inside Receptor Fixer.exe.';
renderSkins();
