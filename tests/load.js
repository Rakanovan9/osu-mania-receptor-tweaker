// Runs index.html's script in Node with a stub page, so its logic can be tested without a browser.
// shortcut: canvases only store raw pixels (drawImage does nothing), use a browser to check drawing.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class FakeImageData {
    constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
}

class FakeCanvas {
    constructor() { this.w = 1; this.h = 1; this.px = null; }
    get width() { return this.w; }
    set width(v) { this.w = v; this.px = null; }
    get height() { return this.h; }
    set height(v) { this.h = v; this.px = null; }
    pixels() { return this.px ||= new FakeImageData(this.w, this.h); }
    getContext() {
        const own = {
            getImageData: () => this.pixels(),
            putImageData: img => { this.pixels().data.set(img.data.subarray(0, this.w * this.h * 4)); }
        };
        return new Proxy(own, { get: (t, k) => t[k] ?? (() => ({ addColorStop() {} })), set: () => true });
    }
    toDataURL() { return 'data:,'; } // thumbnails
    // "PNG" bytes here: width, height (16-bit) and raw RGBA; fakeImage below reads them back
    toBlob(done) { done(new Blob([new Uint16Array([this.w, this.h]), this.pixels().data])); }
}

function element(tag) {
    if (tag === 'canvas') return Object.assign(new FakeCanvas(), { style: {}, parentElement: element('div') });
    const classes = new Set();
    return {
        style: {}, dataset: {}, value: '', innerHTML: '', textContent: '', clientWidth: 400, clientHeight: 300,
        classList: {
            add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c),
            toggle: (c, on = !classes.has(c)) => { if (on) classes.add(c); else classes.delete(c); return on; }
        },
        addEventListener() {}, setCustomValidity() {}, showModal() { this.open = true; }, close() { this.open = false; }, setAttribute() {}, removeAttribute() {}, appendChild() {}, remove() {}, click() {}, focus() {},
        querySelector: () => null, querySelectorAll: () => [], contains: () => false, closest: () => null
    };
}

// The min / max and <option> values the page's HTML gives an element (the page validates against them)
function limits(html, id) {
    const tag = html.match(new RegExp(`<\\w+[^<>]*\\bid="${id}"[^<>]*>`))?.[0] || '';
    const list = html.match(new RegExp(`<select id="${id}"[^>]*>([\\s\\S]*?)</select>`))?.[1] || '';
    return {
        ...Object.fromEntries([...tag.matchAll(/\b(min|max)="([^"]*)"/g)].map(m => [m[1], m[2]])),
        options: [...list.matchAll(/value="([^"]*)"/g)].map(m => ({ value: m[1] }))
    };
}

// Returns run(code): evaluates code inside the page's script scope, e.g. run('S') or run('setMode')('make').
function loadPage(storage = {}) {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
    const els = {};
    const document = Object.assign(element('document'), {
        getElementById: id => els[id] ||= Object.assign(element(id.startsWith('cv') ? 'canvas' : 'div'), limits(html, id)),
        createElement: element, body: element('body'), activeElement: null,
        // Page-wide listeners are kept, so a test can send them an event: document.on.keydown(event)
        on: {}, addEventListener(type, fn) { this.on[type] = fn; }
    });
    const ctx = vm.createContext({
        document, console, Blob, TextEncoder, TextDecoder, atob, btoa, setTimeout: () => 0, setInterval: () => 0, clearTimeout() {},
        requestAnimationFrame() {}, ImageData: FakeImageData, navigator: {}, location: { protocol: 'file:' },
        ResizeObserver: class { observe() {} }, URL: { createObjectURL: () => '', revokeObjectURL() {} },
        getComputedStyle: () => ({ paddingLeft: '0', paddingRight: '0', paddingTop: '0', paddingBottom: '0' }),
        localStorage: { getItem: k => storage[k] ?? null, setItem: (k, v) => { storage[k] = String(v); }, removeItem: k => { delete storage[k]; } }
    });
    ctx.window = ctx;
    ctx.addEventListener = () => {};
    vm.runInContext(script, ctx);
    for (const file of ['etterna.js', 'from-etterna.js', 'from-etterna-ui.js', 'game-settings.js', 'judgements.js', 'skins.js', 'shrink-osu.js']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), ctx);
    }
    ctx.readImage = async blob => {
        const b = new Uint8Array(await blob.arrayBuffer());
        const [w, h] = new Uint16Array(b.buffer.slice(0, 4));
        const c = element('canvas');
        c.width = w;
        c.height = h;
        c.pixels().data.set(b.subarray(4));
        return c;
    };
    return code => vm.runInContext(code, ctx);
}

// Bytes of a w×h fake image, opaque white inside [left, right) × [top, bottom)
async function fakeImage(w, h, left, top, right, bottom) {
    const c = element('canvas');
    c.width = w;
    c.height = h;
    const { data } = c.pixels();
    for (let y = top; y < bottom; y++) data.fill(255, (y * w + left) * 4, (y * w + right) * 4);
    const blob = await new Promise(done => c.toBlob(done));
    return new Uint8Array(await blob.arrayBuffer());
}

// An in-memory skin folder with the same read / write as the page's. files: { 'skin.ini': text or bytes, ... }
function fakeSkin(files) {
    const store = new Map(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? new TextEncoder().encode(v) : v]));
    const keyOf = rel => [...store.keys()].find(k => k.toLowerCase() === rel.toLowerCase());
    return {
        name: 'Test skin', store,
        async read(rel) { return store.get(keyOf(rel)) ?? null; },
        async write(rel, bytes) { store.set(keyOf(rel) ?? rel, new Uint8Array(bytes)); },
        async times() { return {}; },
        async backups() { return []; },
        text: rel => new TextDecoder().decode(store.get(keyOf(rel)))
    };
}

// Opens a fake skin on a key mode, like "Open skin folder" does.
async function openFakeSkin(run, fs, keys) {
    run('(fs, keys) => { S.skin = { fs, name: fs.name, ini: null, keys: 0, targets: new Set([keys]), cache: new Map(), msg: null, pending: null, plan: null, busy: false }; }')(fs, keys);
    run('bytes => { S.skin.ini = new SkinIni(bytes); }')(await fs.read('skin.ini'));
    await run('loadSkinKeys')(keys);
}

module.exports = { loadPage, fakeImage, fakeSkin, openFakeSkin };
