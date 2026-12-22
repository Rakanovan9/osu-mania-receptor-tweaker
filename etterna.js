// STUB: placeholder for the real Etterna conversion, only so the page runs; replaced at merge.
const ETTERNA_GAMES = {
    4: { game: 'dance', lanes: ['Left', 'Down', 'Up', 'Right'] },
    7: { game: 'kb7', lanes: ['Key1', 'Key2', 'Key3', 'Key4', 'Key5', 'Key6', 'Key7'] }
};

async function etternaSkin(sk, keys, { name, upscroll, swap23 }) {
    const draw = (color, shape) => {
        const c = document.createElement('canvas');
        c.width = c.height = 128;
        const ctx = c.getContext('2d');
        ctx.fillStyle = ctx.strokeStyle = color;
        shape(ctx);
        return c;
    };
    const note = draw('#d8d8e0', ctx => { ctx.beginPath(); ctx.arc(64, 64, 52, 0, 7); ctx.fill(); });
    const receptor = draw('#a8a8a8', ctx => { ctx.lineWidth = 8; ctx.beginPath(); ctx.arc(64, 64, 52, 0, 7); ctx.stroke(); });
    const body = draw('#8c8c96', ctx => ctx.fillRect(25, 0, 78, 128));
    const tail = draw('#8c8c96', ctx => ctx.fillRect(25, upscroll ? 0 : 64, 78, 64));
    const lane = button => ({ button, note, head: note, body, tail, receptor, pressed: receptor });
    return {
        game: ETTERNA_GAMES[keys].game, name, files: [], swap23,
        notes: ['Hit lighting and stage images.', 'ColumnWidth and HitPosition are set inside Etterna.'],
        lanes: ETTERNA_GAMES[keys].lanes.map(lane)
    };
}

async function etternaZip(result) {
    const zip = new JSZip();
    zip.file(`NoteSkins/${result.game}/${result.name}/stub.txt`, 'Placeholder noteskin.');
    return zip.generateAsync({ type: 'blob' });
}
