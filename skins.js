// The skin library: finds osu!'s Skins folder, lists its skins on the start screen and in the top bar's menu.
// Loaded after index.html's own script and shares its scope, like etterna.js.

// state: 'looking' (not read yet), 'list', 'none' (no folder), 'ask' (browser: needs a click to read it again)
const LIB = { state: 'looking', skins: [], folder: '', current: null, root: null, menu: false, wasStart: false, turn: 0 };
// The start screen and the menu have the same search and list. active: the highlighted skin's name
const PICKERS = Object.fromEntries(['start', 'menu'].map(id => [id, { id, active: null, hits: [] }]));

const NO_SKINS = 'No skins in that folder. Choose the Skins folder inside your osu! folder.';
const skinDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

const libApi = () => window.pywebview?.api?.skins_info ? window.pywebview.api : null;
// WebView2 has this from the start, pywebview's api arrives only after the page has loaded
const inApp = () => !!window.chrome?.webview;

// The skin osu! uses first, then newest first
function sortSkins(skins, current) {
    const inUse = s => s.name.toLowerCase() === current?.toLowerCase();
    return skins.slice().sort((a, b) => inUse(b) - inUse(a) || b.time - a.time);
}

const filterSkins = (skins, query) => skins.filter(s => s.name.toLowerCase().includes(query.trim().toLowerCase()));

function setLib({ state, skins = [], folder = '', current = null }) {
    Object.assign(LIB, { state, folder, current, skins: sortSkins(skins, current) });
    renderSkins();
}

// The chosen Skins folder is remembered between visits (browser only); when storage fails it just is not
function skinStore(mode, act) {
    return new Promise((done, fail) => {
        const open = indexedDB.open('receptorFixer', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('handles');
        open.onerror = fail;
        open.onsuccess = () => {
            const req = act(open.result.transaction('handles', mode).objectStore('handles'));
            req.onsuccess = () => done(req.result);
            req.onerror = fail;
        };
    }).catch(() => null);
}

// The folder's direct subfolders that have a skin.ini
async function listSkins(root) {
    const dirs = [];
    for await (const h of root.values()) if (h.kind === 'directory') dirs.push(h);
    const skins = await Promise.all(dirs.map(async dir => {
        try {
            const ini = await dir.getFileHandle('skin.ini').catch(() => dir.getFileHandle('Skin.ini'));
            return { name: dir.name, time: (await ini.getFile()).lastModified, dir };
        } catch {
            return null;
        }
    }));
    return skins.filter(Boolean);
}

async function readLib() {
    const api = libApi();
    if (api) {
        const info = await api.skins_info();
        return info.found ? { ...info, state: 'list' } : { state: 'none' };
    }
    LIB.root ||= typeof indexedDB === 'undefined' ? null : await skinStore('readonly', s => s.get('skins'));
    if (!LIB.root) return { state: 'none' };
    const folder = LIB.root.name;
    if (await LIB.root.queryPermission({ mode: 'readwrite' }) !== 'granted') return { state: 'ask', folder };
    return { state: 'list', folder, skins: await listSkins(LIB.root) };
}

// The old list stays up until the new one arrives; only the latest read counts
async function refreshSkins() {
    if (!libApi() && inApp()) return; // pywebviewready brings us back
    const turn = ++LIB.turn;
    try {
        const lib = await readLib();
        if (turn === LIB.turn) setLib(lib);
    } catch {
        if (turn === LIB.turn && LIB.state === 'looking') setLib({ state: 'none' });
    }
}

async function chooseFolder() {
    try {
        const api = libApi();
        if (api) {
            const info = await api.choose_skins_folder();
            if (info === false) return showToast(NO_SKINS);
            if (!info) return;
            LIB.turn++;
            setLib({ ...info, state: info.found ? 'list' : 'none' });
        } else if (window.showDirectoryPicker) {
            let root = await window.showDirectoryPicker({ id: 'skins', mode: 'readwrite' });
            let skins = await listSkins(root);
            if (!skins.length) { // the osu! folder itself also works
                const sub = await root.getDirectoryHandle('Skins').catch(() => null);
                if (sub) skins = await listSkins(root = sub);
            }
            if (!skins.length) return showToast(NO_SKINS);
            LIB.turn++;
            LIB.root = root;
            if (typeof indexedDB !== 'undefined') skinStore('readwrite', s => s.put(root, 'skins'));
            setLib({ state: 'list', folder: root.name, skins });
        } else {
            showToast('This browser cannot open folders. Use the desktop app, Chrome or Edge.');
        }
    } catch (e) {
        if (e?.name !== 'AbortError') showToast('Could not open the folder.');
    }
}

// The browser asks again on a new visit, and only from a click
async function grantSkins() {
    try {
        if (await LIB.root.requestPermission({ mode: 'readwrite' }) === 'granted') await refreshSkins();
    } catch {
        showToast('Could not open the folder.');
    }
}

function openListed(skin) {
    closeMenu(true);
    if (S.skin?.busy) return showToast('Wait for the save to finish.');
    return openFS(async () => {
        if (skin.dir) return handleFS(skin.dir);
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
    $('libNoneText').textContent = libApi()
        ? 'The app looked where osu! is installed and found no Skins folder. Choose it once and it will be remembered.'
        : 'Choose osu!’s Skins folder once and this page will remember it.';
    show('libFolder', state === 'list' || state === 'ask');
    $('libPath').textContent = `\u200E${LIB.folder}\u200E`; // the marks keep "(2)" at its end in place
    $('libPath').title = LIB.folder;
    show('libLooking', state === 'looking');
    show('libGrant', state === 'ask');
    show('startPick', state === 'list');
    if (state === 'list') paintPicker(PICKERS.start);
}

function paintMenu() {
    const { state } = LIB;
    show('menuPick', state === 'list');
    show('menuLooking', state === 'looking');
    show('menuGrant', state === 'ask');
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
renderSkins();
