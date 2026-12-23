<div align="center">

<img src="icons/icon-192.png" width="96" alt="">

# osu!mania Receptor Fixer

Fix osu!mania receptor images for any `ColumnWidth` and `HitPosition`.

![Windows](https://img.shields.io/badge/desktop-Windows%2010%20%2F%2011-0078d4)
![Offline](https://img.shields.io/badge/works-offline-2ea44f)

<img src="screenshots/tweak.png" alt="Tweak tab" width="720">

</div>

## Features

- **Restore:** turn a skin receptor back into a square image.
- **Make:** turn a square image into a receptor, or a full arrow set (1–10 keys).
- **Tweak:** move a receptor to new values, for example `HitPosition` 467 → 432.
- **Skin folder:** open a skin and tweak all its receptors at once, for any key mode (1K–10K).
- **Centering:** center the playfield for your screen ratio.
- **Lane cover:** a `mania-stage-bottom` cover from the top or bottom, only as wide as the columns.
- **Auto-detect:** finds the values a receptor was made for.
- **1x and @2x:** both saved, with an in-game preview.
- **Etterna:** save an open 4K or 7K skin as an Etterna noteskin, long notes included (normal and percy).

## Screenshots

### Restore

<p align="center"><img src="screenshots/restore.png" alt="Restore tab" width="720"></p>

### Make

<p align="center"><img src="screenshots/make.png" alt="Make tab" width="720"></p>

### Etterna

<p align="center"><img src="screenshots/etterna.png" alt="Etterna tab" width="720"></p>

> [!NOTE]
> When saving into a skin, the old files are backed up to `_receptor backup` inside the skin folder.

## Etterna noteskins

Open a skin, go to **Etterna**, save the ZIP and extract it into Etterna's main folder.

- **Normal LNs** end where osu!'s do: at the middle of where a note would be when you let go.
- **Percy LNs** (a very tall body image with clear rows on top) keep their gap and their drawn end, so they look as short as in osu!.
- **Stretched LNs** (`NoteBodyStyle: 0`) stay stretched.
- **Receptors** are drawn over the notes, as in osu!, or under them if the skin sets `KeysUnderNotes: 1`.

With notes falling down, Etterna shows only the head of a hold that is shorter than its gap and end.

## Run

- **Windows:** `Receptor Fixer.exe` is in this repo's Releases. No install needed.
- **Browser:** open `index.html`. Opening skin folders needs Chrome or Edge.

Everything runs locally. Nothing is uploaded.

## Build the exe

Run `desktop\build.bat` (needs Python 3.9+). Output: `dist\Receptor Fixer.exe`.
