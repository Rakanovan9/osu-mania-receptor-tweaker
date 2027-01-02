"""Desktop wrapper: opens index.html in a native window (Edge WebView2) and
gives the page a native "Save as" dialog and skin folder access through window.pywebview.api."""

import base64
import ctypes
import functools
import json
import os
import re
import shutil
import sys
import tempfile
import threading
import winreg

import webview

import etterna

APP_VERSION = "2.3.0"
APP_TITLE = f"osu!mania Receptor Fixer v{APP_VERSION}"
SKINS_DIR = os.path.expandvars(r"%LOCALAPPDATA%\osu!\Skins")
BACKUP_DIR = "_receptor backup"
_RESERVED_NAME = re.compile(r"(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?", re.I)


def web_root():
    # PyInstaller unpacks bundled files to sys._MEIPASS/web; in development the
    # page lives in the project folder one level above this script.
    if getattr(sys, "frozen", False):
        return os.path.join(sys._MEIPASS, "web")
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _settings_file():
    return os.path.join(os.environ.get("APPDATA", ""), "Receptor Fixer", "settings.json")


def _load_settings():
    try:
        with open(_settings_file(), encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _save_setting(key, value):
    data = {**_load_settings(), key: value}
    try:
        path = _settings_file()
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f)
    except OSError:
        pass  # still used until the app closes


def _registry_commands():
    """The "open with" commands osu! (stable) registered; lazer has no skin folders."""
    for name in ("osustable.File.osk", "osustable.Uri.osu", "osu!"):
        try:
            key = rf"Software\Classes\{name}\shell\open\command"
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as handle:
                yield str(winreg.QueryValueEx(handle, "")[0])
        except OSError:
            pass


def _list_skins(folder):
    """[{"name", "time"}] of the direct subfolders with a skin.ini, newest first."""
    skins = []
    try:
        with os.scandir(folder) as entries:
            for entry in entries:
                ini = os.path.join(entry.path, "skin.ini")
                try:
                    if os.path.isfile(ini):
                        time = max(os.stat(entry.path).st_mtime, os.stat(ini).st_mtime)
                        skins.append({"name": entry.name, "time": int(time * 1000)})
                except OSError:
                    pass
    except OSError:
        pass
    return sorted(skins, key=lambda s: s["time"], reverse=True)


def _cfg_values(folder, names):
    """{name: value} of those lines of osu!'s .cfg. That file also holds the login: nothing else is kept."""
    cfg = os.path.join(os.path.dirname(folder), f"osu!.{os.environ.get('USERNAME', '')}.cfg")
    values = {}
    try:
        with open(cfg, encoding="utf-8-sig", errors="replace") as f:
            for line in f:
                key, _, value = line.partition("=")
                if key.strip() in names:
                    values.setdefault(key.strip(), value.strip())
    except OSError:
        pass
    return values


def _current_skin(folder, names):
    """The skin osu! uses, from its .cfg."""
    value = _cfg_values(folder, {"Skin"}).get("Skin", "").casefold()
    return next((n for n in names if n.casefold() == value), None)


def _valid_skin_name(name):
    """Returns a trimmed Windows-safe skin folder name, or raises ValueError."""
    if not isinstance(name, str):
        raise ValueError("bad skin name")
    clean = name.strip()
    if (not clean or len(clean) > 80
            or re.search(r'[<>:"/\\|?*\x00-\x1f\x7f]', clean)
            or clean in (".", "..")
            or clean[0] in ". " or clean[-1] in ". "
            or _RESERVED_NAME.fullmatch(clean)):
        raise ValueError("bad skin name")
    return clean


def _skin_exists(parent, clean_name, target):
    if os.path.exists(target):
        return True
    folded = clean_name.casefold()
    try:
        with os.scandir(parent) as entries:
            return any(e.name.casefold() == folded for e in entries)
    except OSError:
        return False


def _copy_ignore(dirpath, names):
    ignored = set()
    isjunction = getattr(os.path, "isjunction", None)
    for name in names:
        if name.casefold() == BACKUP_DIR.casefold():
            ignored.add(name)
            continue
        full = os.path.join(dirpath, name)
        if os.path.islink(full) or (isjunction and isjunction(full)):
            ignored.add(name)
    return ignored


def _prepare_skin_files(stage_dir, files, require_non_empty=False):
    if not isinstance(files, list) or (require_non_empty and not files):
        raise ValueError("no files to install" if require_non_empty and files == [] else "bad file list")
    prepared, seen = [], set()
    top = os.path.normcase(os.path.normpath(stage_dir))
    for item in files:
        if not isinstance(item, dict) or "path" not in item or "data_b64" not in item:
            raise ValueError("bad file entry")
        rel, data_b64 = item["path"], item["data_b64"]
        if not isinstance(rel, str) or not rel or re.search(r"[\x00-\x1f\x7f]", rel):
            raise ValueError("bad file path")
        if not isinstance(data_b64, str):
            raise ValueError("bad file data")
        path = etterna.inside(stage_dir, rel)
        if os.path.normcase(os.path.normpath(path)) == top:
            raise ValueError("bad file path")
        key = os.path.relpath(path, stage_dir).replace("\\", "/").casefold()
        if key in seen:
            raise ValueError(f"duplicate file path: {rel}")
        seen.add(key)
        prepared.append((path, base64.b64decode(data_b64, validate=True)))
    return prepared


def _write_skin_files(prepared):
    for path, data in prepared:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(data)


def _ask_folder(start):
    result = webview.windows[0].create_file_dialog(webview.FOLDER_DIALOG, directory=start or "")
    if not result:
        return None
    return result if isinstance(result, str) else result[0]


class Api:
    def __init__(self):
        self._skins = {}  # id -> skin folder the page opened; each call names its own, so a write cannot reach another
        self._lock = threading.Lock()
        saved = _load_settings()
        self._choice = str(saved["skins_folder"]) if "skins_folder" in saved else None
        self._etterna = str(saved["etterna_folder"]) if "etterna_folder" in saved else None

    def app_version(self):
        return APP_VERSION

    def _skins_folder(self):
        """(folder, its skins) from the saved choice, the registry or the default place; else (None, [])."""
        def candidates():
            yield self._choice
            for command in _registry_commands():
                exe = re.match(r'\s*(?:"([^"]+)"|(.+?\.exe))', command, re.I)
                if exe:
                    yield os.path.join(os.path.dirname(exe[1] or exe[2]), "Skins")
            yield SKINS_DIR

        for folder in candidates():
            skins = _list_skins(folder) if folder else []
            if skins:
                return folder, skins
        return None, []

    def skins_info(self):
        folder, skins = self._skins_folder()
        current = _current_skin(folder, [s["name"] for s in skins]) if folder else None
        return {"folder": folder, "found": bool(folder), "current": current, "skins": skins}

    def choose_skins_folder(self):
        """Lets the user pick the Skins folder (or the osu! folder). Returns skins_info(),
        None if cancelled, or False if there are no skins there."""
        picked = _ask_folder(self._skins_folder()[0])
        if not picked:
            return None
        # not realpath: osu!'s .cfg is beside Skins even when Skins is a junction to another place
        folder = os.path.abspath(picked)
        if not _list_skins(folder):
            folder = os.path.join(folder, "Skins")
            if not _list_skins(folder):
                return False
        self._choice = folder
        _save_setting("skins_folder", folder)
        return self.skins_info()

    def pick_skin(self):
        """Shows a folder dialog (starting in osu!'s Skins folder). Returns {"id", "name"} of the picked skin,
        None if cancelled, or False if the folder has no skin.ini."""
        picked = _ask_folder(self._skins_folder()[0])
        return self._open(picked) if picked else None

    def open_skin(self, name):
        """Like pick_skin for a skin listed by skins_info(), else False. Only a listed name, never a path."""
        folder, skins = self._skins_folder()
        if not any(s["name"] == name for s in skins):
            return False
        return self._open(os.path.join(folder, name), name)

    def _open(self, folder, name=None):
        folder = os.path.realpath(folder)
        if not os.path.isfile(os.path.join(folder, "skin.ini")):
            return False
        with self._lock:
            skin = len(self._skins) + 1
            self._skins[skin] = folder
        return {"id": skin, "name": name or os.path.basename(folder)}

    def _path(self, skin, rel):
        root = self._skins.get(skin)
        if not root:
            raise ValueError("no skin folder open")
        return etterna.inside(root, rel)

    def read_file(self, skin, rel):
        """The file's bytes as base64, or None if the skin has no such file (skin.ini can name one outside it)."""
        try:
            path = self._path(skin, rel)
        except ValueError:
            return None
        if not os.path.isfile(path):
            return None
        with open(path, "rb") as f:
            return base64.b64encode(f.read()).decode()

    def write_file(self, skin, rel, data_b64):
        data = base64.b64decode(data_b64)
        path = os.path.realpath(self._path(skin, rel))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        # Written beside it first: a full disk must not leave half a file, in the skin or in a backup
        part = path + ".part"
        try:
            with open(part, "wb") as f:
                f.write(data)
            os.replace(part, path)
        except OSError:
            if os.path.exists(part):
                os.remove(part)
            raise
        return True

    def list_backups(self, skin):
        """[{"dir", "files"}] of the skin's backups, newest first."""
        try:
            root = self._path(skin, BACKUP_DIR)
            names = os.listdir(root)
        except (ValueError, OSError):
            return []
        found = []
        for name in names:
            stamp = re.fullmatch(r"(\d{4}-\d\d-\d\d \d\d-\d\d-\d\d)(?: \((\d+)\))?", name)
            if not stamp:
                continue
            top = os.path.join(root, name)
            files = sorted(os.path.relpath(os.path.join(d, f), top).replace("\\", "/")
                           for d, _, inside in os.walk(top) for f in inside)
            if files:
                order = (stamp[1], int(stamp[2] or 0))
                found.append((order, {"dir": f"{BACKUP_DIR}/{name}", "files": files}))
        return [backup for _, backup in sorted(found, key=lambda b: b[0], reverse=True)]

    def file_times(self, skin, rels):
        """{rel: modified time in ms, or None if the skin has no such file}."""
        times = {}
        for rel in rels:
            try:
                path = self._path(skin, rel)
                times[rel] = os.stat(path).st_mtime * 1000 if os.path.isfile(path) else None
            except (ValueError, OSError):
                times[rel] = None
        return times

    def show_in_folder(self, skin, rel=""):
        """Opens a folder of the skin in Explorer. Only a real folder, so it can never start or open a file."""
        try:
            path = self._path(skin, rel)
            if not os.path.isdir(path):
                return False
            # the trailing backslash stops "foo" from starting a "foo.exe" beside it
            os.startfile(os.path.join(path, ""))
        except (ValueError, OSError):
            return False
        return True

    def osu_settings(self):
        """The few lines of osu!'s .cfg that have an Etterna counterpart, as strings."""
        folder = self._skins_folder()[0]
        return _cfg_values(folder, {
            "ManiaSpeed", "Width", "Height", "WidthFullscreen", "HeightFullscreen", "Fullscreen",
            "ManiaLayouts4K", "ManiaLayouts7K"}) if folder else {}

    def etterna_info(self, profile=None):
        return etterna.info(etterna.find(self._etterna), profile)

    def choose_etterna_folder(self):
        """Returns etterna_info(), None if cancelled, or False if that folder is not Etterna's."""
        picked = _ask_folder(etterna.find(self._etterna))
        if not picked:
            return None
        folder = etterna.valid_folder(picked)
        if not folder:
            return False
        self._etterna = folder
        _save_setting("etterna_folder", folder)
        return self.etterna_info()

    def etterna_read(self, rel):
        root = etterna.find(self._etterna)
        return etterna.read(root, rel) if root else None

    def etterna_list(self, rel):
        root = etterna.find(self._etterna)
        return etterna.listing(root, rel) if root else {"dirs": [], "files": []}

    def etterna_install(self, files, settings, profile=None, new_profile=None):
        with self._lock:
            saved = _load_settings().get("judgement_hashes")
            ours = saved if isinstance(saved, list) else []
            return etterna.install(etterna.find(self._etterna), files, settings, ours,
                                   lambda new: new and _save_setting("judgement_hashes", (ours + new)[-50:]),
                                   profile, new_profile)

    def etterna_undo(self):
        with self._lock:
            return etterna.undo(etterna.find(self._etterna))

    def install_osu_skin(self, name, files):
        """Creates a new skin folder in osu!'s Skins folder from [{"path", "data_b64"}], never overwriting."""
        with self._lock:
            skins_dir = self._skins_folder()[0]
            if not skins_dir:
                raise ValueError("osu!'s Skins folder was not found; pick it on the Start screen or save as .osk instead")
            clean_name = _valid_skin_name(name)
            target = os.path.join(skins_dir, clean_name)
            if _skin_exists(skins_dir, clean_name, target):
                raise ValueError(f'a skin named "{clean_name}" already exists; pick another name')
            stage_raw = tempfile.mkdtemp(prefix=".receptor-fixer-tmp-", dir=skins_dir)
            try:
                stage_real = os.path.realpath(stage_raw)
                prepared = _prepare_skin_files(stage_real, files, require_non_empty=True)
                _write_skin_files(prepared)
                os.rename(stage_raw, target)
            except BaseException:
                shutil.rmtree(stage_raw, ignore_errors=True)
                raise
            return {"folder": target, "name": clean_name}

    def clone_osu_skin(self, skin, new_name, overrides):
        """Copies an opened osu! skin (without backups) to a new folder and applies [{"path", "data_b64"}] overrides."""
        with self._lock:
            src = self._skins.get(skin)
            if not src:
                raise ValueError("no skin folder open")
            clean_name = _valid_skin_name(new_name)
            parent = self._skins_folder()[0] or os.path.dirname(src)
            target = os.path.join(parent, clean_name)
            if _skin_exists(parent, clean_name, target):
                raise ValueError(f'a skin named "{clean_name}" already exists; pick another name')
            stage_raw = tempfile.mkdtemp(prefix=".receptor-fixer-tmp-", dir=parent)
            try:
                stage_real = os.path.realpath(stage_raw)
                prepared = _prepare_skin_files(stage_real, overrides, require_non_empty=False)
                shutil.copytree(src, stage_raw, ignore=_copy_ignore, dirs_exist_ok=True)
                _write_skin_files(prepared)
                os.rename(stage_raw, target)
            except BaseException:
                shutil.rmtree(stage_raw, ignore_errors=True)
                raise
            return {"folder": target, "name": clean_name}

    def save_file(self, name, data_b64):
        """Shows a Save dialog and writes the file. Returns the path, or None if cancelled."""
        ext = os.path.splitext(name)[1].lower()
        # pywebview's file filter regex only allows letters, digits, underscores and spaces (no "!")
        file_types = ({".zip": "ZIP archive (*.zip)", ".osk": "osu skin (*.osk)"}.get(ext, "PNG image (*.png)"),)
        result = webview.windows[0].create_file_dialog(
            webview.SAVE_DIALOG, save_filename=name, file_types=file_types
        )
        if not result:
            return None
        path = result if isinstance(result, str) else result[0]
        with open(path, "wb") as f:
            f.write(base64.b64decode(data_b64))
        return path


WEBVIEW2 = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"  # Microsoft's own small installer


def _webview2_ready():
    """Without WebView2 pywebview falls back to Internet Explorer, which shows the page broken: ask for it instead."""
    from webview.platforms import winforms
    if winforms.renderer != "mshtml":
        return True
    if ctypes.windll.user32.MessageBoxW(
            None, "Receptor Fixer needs Microsoft Edge WebView2, which is free and missing on this PC.\n\n"
            "Download it from Microsoft now? Run the downloaded file, then open Receptor Fixer again.",
            APP_TITLE, 0x34) == 6:  # yes/no with a warning sign; 6: yes
        os.startfile(WEBVIEW2)
    return False


def main():
    if not _webview2_ready():
        return
    webview.create_window(
        APP_TITLE,
        url=os.path.join(web_root(), "index.html"),
        js_api=Api(),
        width=1200,
        height=900,
        min_size=(760, 600),
        background_color="#1B1B1F",
    )
    # pywebview asks for no caching, but bottle drops that header, and an updated app could show old scripts
    import bottle
    bottle.static_file = functools.partial(bottle.static_file, headers={"Cache-Control": "no-store"})
    # Serve the page over a local http server so canvas pixel reads and fetch behave
    # exactly as in a browser; private_mode=False keeps settings between launches.
    webview.start(http_server=True, private_mode=False)


if __name__ == "__main__":
    main()
