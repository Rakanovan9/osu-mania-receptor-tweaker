<div align="center">

<img src="icons/icon-192.png" width="96" alt="">

# osu!mania Receptor Fixer

Fix osu!mania receptor images for any `ColumnWidth` and `HitPosition`.

![Windows](https://img.shields.io/badge/desktop-Windows%2010%20%2F%2011-0078d4)
![Offline](https://img.shields.io/badge/works-offline-2ea44f)

<img src="screenshots/tweak.png" alt="Tweak tab" width="720">

</div>

## Features

- **Tweak:** move a receptor to new values, for example `HitPosition` 467 → 432.
- **Make:** turn a square image into a receptor, or a full arrow set (1–10 keys).
- **Extract:** turn a skin receptor back into a square image.
- **osu! → Etterna:** set up Etterna like an open 4K or 7K skin: notes, long notes, judgement images, position and size, scroll speed, screen size, keys. One click undoes it.
- **Etterna → osu!:** save one of your Etterna noteskins as an osu! skin.
- **Your skins, listed:** the app finds osu!'s Skins folder by itself, or you choose it once. Search, open, switch.
- **Whole skins:** tweak all receptors of a skin at once, for any key mode (1K–10K).
- **Backups:** every save is backed up. Undo it, or restore any older backup.
- **Centering:** center the playfield for your screen ratio.
- **Lane cover:** a `mania-stage-bottom` cover from the top or bottom, only as wide as the columns.
- **Auto-detect:** finds the values a receptor was made for.
- **1x and @2x:** both saved, with an in-game preview.

## Screenshots

### Start

<p align="center"><img src="screenshots/start.png" alt="Start screen with the list of skins" width="720"></p>

### Make

<p align="center"><img src="screenshots/make.png" alt="Make tab" width="720"></p>

### Extract

<p align="center"><img src="screenshots/extract.png" alt="Extract tab" width="720"></p>

### osu! → Etterna

<p align="center"><img src="screenshots/etterna.png" alt="Etterna tab, from osu! to Etterna" width="720"></p>

### Etterna → osu!

<p align="center"><img src="screenshots/from-etterna.png" alt="Etterna tab, from Etterna to osu!" width="720"></p>

> [!NOTE]
> When saving into a skin, the old files are backed up to `_receptor backup` inside the skin folder. To go back, open the skin menu and pick **Backups…**
> After a save, reload the skin in osu! with Ctrl+Alt+Shift+S.

## Etterna

Works with Etterna's default theme (Rebirth), for 4K and 7K. The stage-bottom image (lane cover) is carried over for downscroll. Other stage images, hit lighting, the combo font and sounds are not converted.

### osu! → Etterna

Open a skin, go to **Etterna**, pick what to take along, close Etterna and press **Set up Etterna**. **Put the old settings back** undoes it; the added noteskin and judgement files stay. **Keys** is off until you turn it on. **Save as ZIP** only gives you the noteskin and judgement files, to extract into Etterna's main folder.

- **Normal LNs** end where osu!'s do: at the middle of where a note would be when you let go.
- **Percy LNs** (a very tall body image with clear rows on top) keep their gap and their drawn end, so they look as short as in osu!.
- **Stretched LNs** (`NoteBodyStyle: 0`) stay stretched.
- **Receptors** are drawn over the notes, as in osu!, or under them if the skin sets `KeysUnderNotes: 1`.

**Play smaller** makes a fullscreen Etterna look like a lower resolution: pick a size such as 1280×720, and black borders fill the rest of the screen, as with osu!'s letterboxing. The notes slow down to match, and the app warns you which scroll speed to use in an osu! skin shrunk to that size (remembering your normal osu! speed so lowering it doesn't double-lower the suggestion or Etterna's CMod). You can also click **Make 1280×720 osu! skin** to create a shrunk copy of the open osu! skin directly in `osu!\Skins` with black borders. Etterna itself runs at your screen's own size. Only playing gets smaller, not the menus.

**Set up Etterna** asks which Etterna profile to override, or makes a new one with a name you can edit. A new profile keeps your own settings and scores untouched: it has its own noteskin, positions, speed, scores and login, and you pick it on Etterna's title screen. Screen size and keys are shared by all profiles.

With notes falling down, Etterna shows only the head of a hold that is shorter than its gap and end.

### Etterna → osu!

Pick an Etterna profile (when you have more than one), a noteskin, a note colour (osu! can't color notes by beat), and an optional skin name, then **Install to osu!** (or **Save as .osk**). osu!'s default stage borders, key light and hit lighting are hidden, and the health bar is a plain white one. Noteskins made of 3D models can't be converted. Scroll speed, screen size and keys are shown for you to set in osu! yourself.

## Run

Download `Receptor Fixer.exe` from this repo's Releases and open it. No install needed. Windows 10 / 11 only. It uses Microsoft Edge WebView2, which most PCs already have; if yours does not, the app offers the download.

**Where skins are found:** the folder you chose, else the one next to the installed osu! (stable), else `%LOCALAPPDATA%\osu!\Skins`. osu!(lazer) has no skin folders. From osu!'s settings file the app reads only the skin in use, the scroll speed, the screen size and the 4K / 7K keys. That file can hold your login, so nothing else is kept from it and it is never changed.

**Where Etterna is found:** the folder you chose, else `Etterna` in `C:\Games`, `C:\` or Program Files. Of its settings files only the lines for what you picked are changed.

Everything runs locally. Nothing is uploaded.

## Build the exe

Run `desktop\build.bat` (needs Python 3.9+). Output: `dist\Receptor Fixer.exe`.
