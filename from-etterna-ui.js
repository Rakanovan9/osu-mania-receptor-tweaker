// The "Etterna → osu!" side of the Etterna tab: pick one of Etterna's noteskins, see it in both games, save it as an
// osu! skin. The conversions are in from-etterna.js, judgements.js and game-settings.js.
'use strict';

function renderFromEtterna() {
    ['etBox', 'bar'].forEach(id => show(id, false));
    setHtml($('etMsg'), '');
}

function drawFromEtterna() {}
