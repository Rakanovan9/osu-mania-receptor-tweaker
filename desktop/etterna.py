"""Reads and changes Etterna's own settings (Rebirth theme). Only whitelisted values leave this module, never a
file's text: the same files hold the login."""

import base64
import hashlib
import json
import math
import os
import re
import secrets
import struct
from xml.sax.saxutils import escape, unescape

QUOTES = {"'": "&apos;", '"': "&quot;"}  # Etterna writes these too
GAMES = {4: ("dance", ["Left", "Down", "Up", "Right"]), 7: ("kb7", [f"Key{i}" for i in range(1, 8)])}
PLACES = [r"C:\Games\Etterna", r"C:\Etterna",
          os.path.expandvars(r"%ProgramFiles%\Etterna"), os.path.expandvars(r"%ProgramFiles(x86)%\Etterna")]
MARKER = b"-- One image per lane and part"  # the line etterna.js writes into its NoteSkin.lua
UNDO = os.path.join("Save", "Receptor Fixer - old settings.json")
JUDGMENTS = "Assets/Judgments/"
AVATARS = "Assets/Avatars/"

# Save/Keymaps.ini key names, without "Key_"
KEYS = frozenset("abcdefghijklmnopqrstuvwxyz0123456789/;'[]-=`") | {
    "comma", "period", "backslash", "space", "up", "down", "left", "right", "enter", "tab", "backspace", "caps lock",
    "insert", "delete", "home", "end", "pgup", "pgdn", "left shift", "right shift", "left ctrl", "right ctrl",
    "left alt", "right alt", "KP /", "KP *", "KP -", "KP +", "KP .", *(f"KP {i}" for i in range(10))}

# setting -> its table in playerConfig.lua (None: the top level)
CONFIG = {"ReceptorSize": None, "ComboLabel": None, "CurrentWidth": None,
          **dict.fromkeys(("NoteFieldX", "NoteFieldY", "JudgmentX", "JudgmentY", "ComboX", "ComboY"),
                          "GameplayXYCoordinates"),
          **dict.fromkeys(("NoteFieldSpacing", "ComboZoom", "ScreenZoom"), "GameplaySizes")}
RANGES = {"DisplayWidth": (320, 16384), "DisplayHeight": (240, 16384), "ReceptorSize": (1, 2000),
          "NoteFieldSpacing": (-2000, 2000), "ComboZoom": (0, 20), "ScreenZoom": (0.1, 1), "CMod": (1, 100000),
          **dict.fromkeys(("NoteFieldX", "NoteFieldY", "JudgmentX", "JudgmentY", "ComboX", "ComboY"), (-10000, 10000))}
BOOLS = ("ComboLabel", "Reverse")
SPEED = re.compile(r"[CM]\d+(\.\d+)?|\d+(\.\d+)?x", re.I)
REVERSE = re.compile(r"(-?\d+% )?reverse", re.I)


def inside(root, rel):
    """root/rel, refused if it leads outside root."""
    # Compared as text first: realpath on a "\\server\share" would contact that server
    path = os.path.normpath(os.path.join(root, rel))
    top = os.path.normcase(os.path.normpath(root))
    if (os.path.normcase(os.path.commonpath([path, root])) != top
            or os.path.normcase(os.path.commonpath([os.path.realpath(path), root])) != top):
        raise ValueError("path outside the folder")
    return path


def _valid(folder):
    return bool(folder) and (os.path.isfile(os.path.join(folder, "Program", "Etterna.exe"))
                             and os.path.isdir(os.path.join(folder, "NoteSkins"))
                             and os.path.isdir(os.path.join(folder, "Save")))


def find(choice):
    """The Etterna folder: the saved choice, without one a likely place; None if there is none."""
    folder = next((f for f in ([choice] if choice else PLACES) if _valid(f)), None)
    return folder and os.path.realpath(folder)


def valid_folder(picked):
    folder = os.path.abspath(picked)
    return folder if _valid(folder) else None


def _screen():
    """The main screen's [width, height] in real pixels, whatever Windows' scaling is; None if unknown."""
    import ctypes
    mode = ctypes.create_string_buffer(220)  # a DEVMODEW: dmSize at 68, dmPelsWidth and dmPelsHeight at 172
    struct.pack_into("H", mode, 68, 220)
    found = ctypes.WinDLL("user32").EnumDisplaySettingsW(None, -1, mode)
    return list(struct.unpack_from("II", mode, 172)) if found else None


def running(folder):
    """True while a program from this folder runs: Etterna writes its settings back when it closes."""
    import ctypes
    from ctypes import wintypes

    kernel = ctypes.WinDLL("kernel32")
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel.QueryFullProcessImageNameW.argtypes = (wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR,
                                                  ctypes.POINTER(wintypes.DWORD))
    kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
    pids, used = (wintypes.DWORD * 8192)(), wintypes.DWORD()
    ctypes.WinDLL("psapi").EnumProcesses(pids, ctypes.sizeof(pids), ctypes.byref(used))
    top = os.path.normcase(os.path.realpath(folder)) + os.sep
    for pid in pids[:used.value // ctypes.sizeof(wintypes.DWORD)]:
        handle = kernel.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not handle:
            continue
        name, size = ctypes.create_unicode_buffer(32768), wintypes.DWORD(32768)
        found = kernel.QueryFullProcessImageNameW(handle, 0, name, ctypes.byref(size))
        kernel.CloseHandle(handle)
        if found and os.path.normcase(os.path.realpath(name.value)).startswith(top):
            return True
    return False


def _names(folder, dirs):
    try:
        with os.scandir(folder) as entries:
            return sorted((e.name for e in entries if e.is_dir() == dirs), key=str.casefold)
    except OSError:
        return []


def _number(value):
    """A number as Etterna's Lua writes it."""
    if value == int(value):
        return str(int(value))
    return f"{value:.6f}".rstrip("0").rstrip(".")


def _parse(text):
    if text in ("true", "false"):
        return text == "true"
    value = float(text)
    if not math.isfinite(value):
        raise ValueError("not a number")
    return int(value) if value.is_integer() else value


def _span(text, label, *patterns):
    """Where the last pattern's group is; each one must match exactly once, inside the group before."""
    start, end = 0, len(text)
    for pattern in patterns:
        found = list(re.compile(pattern).finditer(text, start, end))
        if len(found) != 1:
            raise ValueError(f"can't find {label} exactly once in Etterna's settings")
        start, end = found[0].span(1)
    return start, end


class _Settings:
    """The settings files as text, edited in memory. A setting's id is (kind, ..., name)."""

    def __init__(self, root):
        self.root = root
        self.texts = {}  # path -> [as read (None: no such file), as edited]
        self.skins = {game: {n.casefold() for n in _names(os.path.join(root, "NoteSkins", game), True)}
                      for game, _ in GAMES.values()}

    def _file(self, *parts):
        path = os.path.realpath(os.path.join(self.root, *parts))
        if path not in self.texts:
            try:
                with open(path, "rb") as f:
                    text = f.read().decode("utf-8", "surrogateescape")  # every byte comes back as it was
            except FileNotFoundError:
                text = None
            self.texts[path] = [text, text]
        return path

    def _text(self, path, label):
        text = self.texts[path][1]
        if text is None:
            raise ValueError(f"can't find {label}: Etterna has not saved {os.path.basename(path)} yet. "
                             "Start Etterna once, change any setting and close it")
        return text

    def _put(self, path, span, new):
        text = self.texts[path][1]
        self.texts[path][1] = text[:span[0]] + new + text[span[1]:]

    def changed(self):
        return {path: new.encode("utf-8", "surrogateescape")
                for path, (old, new) in self.texts.items() if new != old}

    def get(self, sid):
        return getattr(self, "_" + sid[0])(sid[1:])

    def set(self, sid, value):
        getattr(self, "_" + sid[0])(sid[1:], value)

    # ("pref", name): a line of Preferences.ini
    def _pref(self, sid, *new):
        name, path = sid[0], self._file("Save", "Preferences.ini")
        span = _span(self._text(path, name), name, rf"(?m)^{name}=([^\r\n]*)")
        if not new:
            return _parse(self.texts[path][1][slice(*span)])
        value = new[0]
        self._put(path, span, f"{value:.6f}" if name == "DisplayAspectRatio" else _number(value))

    # ("pc", profile, mode or "", name): playerConfig.lua
    def _pc(self, sid, *new):
        profile, mode, name = sid
        path = self._file("Save", "LocalProfiles", profile, "Rebirth_settings", "playerConfig.lua")
        table = CONFIG[name]
        value = rf'(?<![\w"]){name}= ([-+\w.]+)'
        patterns = [value] if not table else [
            rf"(?<!\w){table}= (\{{(?:[^{{}}]|\{{[^{{}}]*\}})*\}})", rf'\["{mode}"\]= (\{{[^{{}}]*\}})', value]
        span = _span(self._text(path, name), f"{name} {mode}".strip(), *patterns)
        if not new:
            return _parse(self.texts[path][1][slice(*span)])
        self._put(path, span, str(new[0]).lower() if isinstance(new[0], bool) else _number(new[0]))

    def _general(self, profile):
        path = self._file("Save", "LocalProfiles", profile, "Etterna.xml")
        text = self._text(path, "the profile")
        return path, text, _span(text, "GeneralData", r"(?s)<GeneralData>(.*?)</GeneralData>")

    def guid(self, profile):
        path, text, (start, end) = self._general(profile)
        found = re.findall(r"<Guid>([0-9A-Za-z]+)</Guid>", text[start:end])
        if len(found) != 1:
            raise ValueError("can't find the profile's Guid exactly once in Etterna.xml")
        return found[0]

    # ("mod", profile, game, "speed" | "reverse" | "noteskin"): one modifier of the profile's default modifiers
    def _mod(self, sid, *new):
        profile, game, part = sid
        path, text, (start, end) = self._general(profile)
        blocks = list(re.compile(r"(?s)<DefaultModifiers\s*/>|<DefaultModifiers>(.*?)</DefaultModifiers>")
                      .finditer(text, start, end))
        inner = (blocks[0][1] or "") if len(blocks) == 1 else ""
        lines = list(re.finditer(rf"(?s)<{game}\s*/>|<{game}>(.*?)</{game}>", inner))
        if len(blocks) != 1 or len(lines) > 1:
            raise ValueError(f"can't find the {game} modifiers exactly once in Etterna.xml")
        items = [i.strip() for i in unescape((lines[0][1] or "") if lines else "", {v: k for k, v in QUOTES.items()}).split(",") if i.strip()]

        def is_part(item):
            if part == "noteskin":
                return item.casefold() in self.skins[game]
            return bool((SPEED if part == "speed" else REVERSE).fullmatch(item))

        if not new:
            return next((i for i in reversed(items) if is_part(i)), None)
        rest = [i for i in items if not is_part(i)]
        if new[0]:
            # speed first, then reverse; the noteskin last, so it wins over an older one
            at = {"speed": 0, "reverse": int(bool(rest) and bool(SPEED.fullmatch(rest[0]))),
                  "noteskin": len(rest)}[part]
            rest.insert(at, new[0])
        eol = "\r\n" if "\r\n" in text else "\n"
        line = f"<{game}>{escape(', '.join(rest), QUOTES)}</{game}>" if rest else ""
        if lines:
            inner = inner[:lines[0].start()] + line + inner[lines[0].end():]
        elif line:
            inner = f"{inner.rstrip() if inner.strip() else ''}{eol}\t\t\t{line}{eol}\t\t"
        block = f"<DefaultModifiers>{inner}</DefaultModifiers>" if inner.strip() else "<DefaultModifiers/>"
        self._put(path, blocks[0].span(), block)

    def _section(self, game):
        path = self._file("Save", "Keymaps.ini")
        text = self._text(path, "the keys")
        found = list(re.finditer(rf"(?ms)^\ufeff?\[{game}\][ \t]*\r?$\n?(.*?)(?=^\[|\Z)", text))
        if len(found) > 1:
            raise ValueError(f"can't find the [{game}] keys exactly once in Keymaps.ini")
        return path, text, found[0].span(1) if found else None

    def key_lines(self, game):
        _, text, span = self._section(game)
        return re.findall(r"(?m)^([12]_[^=\r\n]+)=", text[slice(*span)]) if span else []

    # ("key", game, line): a line of Keymaps.ini, None if it has none
    def _key(self, sid, *new):
        game, name = sid
        path, text, span = self._section(game)
        body = text[slice(*span)] if span else ""
        found = list(re.finditer(rf"(?m)^{re.escape(name)}=([^\r\n]*)(\r?\n)?", body))
        if len(found) > 1:
            raise ValueError(f"can't find {name} exactly once in Keymaps.ini")
        if not new:
            return found[0][1] if found else None
        eol = "\r\n" if "\r\n" in text else "\n"
        line = "" if new[0] is None else f"{name}={new[0]}"
        if found:
            a, b = found[0].span() if new[0] is None else (found[0].start(), found[0].end(1))
            self._put(path, (span[0] + a, span[0] + b), line)
        elif line and span:
            at = span[0] + len(body.rstrip("\r\n"))
            self._put(path, (at, at), (eol if at and text[at - 1] != "\n" else "") + line
                      + ("" if text[at:at + 1] in ("\r", "\n") else eol))
        elif line:  # a game mode Etterna has not been switched to yet has no section
            self._put(path, (len(text), len(text)),
                      ("" if text.endswith("\n") or not text else eol) + f"[{game}]{eol}{line}{eol}")

    # ("judgment", guid): the profile's entry in assetsConfig.lua, None if it has none
    def _judgment(self, sid, *new):
        guid, path = sid[0], self._file("Save", "Rebirth_settings", "assetsConfig.lua")
        text = self.texts[path][1]
        if text is None:  # Rebirth saves it only once something was picked
            if new and new[0] is not None:
                self.texts[path][1] = f'return {{judgment= {{["{guid}"]= "{new[0]}"}}}}'
            return None
        span = _span(text, "the judgement table",
                     r'(?<!\w)judgment= (\{(?:"(?:\\.|[^"\\\r\n])*"|[^{}"])*\})')
        entry = rf'(?:\["{guid}"\]|(?<![\w"]){guid})= "((?:\\.|[^"\\\r\n])*)"'
        found = list(re.compile(entry).finditer(text, *span))
        if len(found) > 1:
            raise ValueError("can't find the judgement exactly once in assetsConfig.lua")
        if not new:
            return found[0][1] if found else None
        value = new[0]
        if value is None:
            if found:
                a, b = found[0].span()
                after = re.compile(r",\s*").match(text, b)
                before = re.search(r",\s*$", text[:a])
                self._put(path, (a, after.end()) if after else (before.start() if before else a, b), "")
        elif found:
            self._put(path, found[0].span(1), value)
        else:
            empty = not text[span[0] + 1:span[1] - 1].strip()
            self._put(path, (span[0] + 1,) * 2, f'["{guid}"]= "{value}"' + ("" if empty else ", "))


def _profiles(root):
    """What Etterna's title screen lists: [{"id", "name", "plays", "arrows", "seconds", "rating", "avatar"}], and "noteskin" (4K)."""
    base = os.path.join(root, "Save", "LocalProfiles")

    def text(*parts):
        try:
            with open(os.path.join(*parts), encoding="utf-8-sig", errors="replace") as f:
                return f.read()
        except OSError:
            return ""

    assets, edit, found = text(root, "Save", "Rebirth_settings", "assetsConfig.lua"), _Settings(root), []
    for profile in sorted(_names(base, True)):
        xml = text(base, profile, "Etterna.xml").partition("</GeneralData>")[0]

        def number(name):
            value = re.search(rf"<{name}>(\d+(?:\.\d+)?)</{name}>", xml)
            return float(value[1]) if value else 0

        name = (re.search(r"(?m)^DisplayName=[ \t]*([^\r\n]*\S)", text(base, profile, "Editable.ini"))
                or re.search(r"<DisplayName>\s*([^<]*[^<\s])", xml))
        guid = re.search(r"<Guid>([0-9A-Za-z]+)</Guid>", xml)
        avatar = guid and re.search(rf'(?<!\w)avatar= \{{[^{{}}]*?(?<!\w)(?:\[")?{guid[1]}(?:"\])?= "([^"]*)"', assets)
        try:
            noteskin = edit.get(("mod", profile, "dance", "noteskin"))
        except (ValueError, OSError):
            noteskin = None
        found.append({"id": profile, "name": unescape(name[1], {v: k for k, v in QUOTES.items()}) if name else profile,
                      "plays": int(number("NumTotalSongsPlayed")), "arrows": int(number("TotalTapsAndHolds")),
                      "seconds": int(number("TotalSessionSeconds")), "rating": number("PlayerRating"),
                      "avatar": avatar[1] if avatar and avatar[1].startswith(AVATARS) else AVATARS + "_fallback.png",
                      "noteskin": noteskin})
    return found


def _new_profile(root, edit, name):
    """Adds a profile to edit, with the current one's theme settings and modifiers but not its login or scores."""
    if not isinstance(name, str) or not name.strip() or len(name) > 64 or re.search(r"[\x00-\x1f]", name):
        raise ValueError("bad profile name")
    if name.strip().casefold() in {p["name"].casefold() for p in _profiles(root)}:
        raise ValueError(f"there is an Etterna profile \"{name.strip()}\" already")
    base = _profile(root)
    ids = [int(n) for n in _names(os.path.join(root, "Save", "LocalProfiles"), True) if re.fullmatch(r"\d{8}", n)]
    profile = f"{max(ids, default=-1) + 1:08d}"
    guid = secrets.token_hex(8)
    _, text, (start, end) = edit._general(base)
    mods = re.search(r"(?s)<DefaultModifiers>.*?</DefaultModifiers>", text[start:end])
    edit.texts[edit._file("Save", "LocalProfiles", profile, "Etterna.xml")][1] = (
        '<?xml version="1.0" encoding="UTF-8" ?>\n<Stats>\n<GeneralData>\n'
        f"<DisplayName>{escape(name.strip(), QUOTES)}</DisplayName>\n<Guid>{guid}</Guid>\n"
        f"{mods[0] if mods else '<DefaultModifiers/>'}\n</GeneralData>\n</Stats>\n")
    theme = ("Rebirth_settings", "playerConfig.lua")
    text = edit.texts[edit._file("Save", "LocalProfiles", base, *theme)][1]
    if text is not None:
        edit.texts[edit._file("Save", "LocalProfiles", profile, *theme)][1] = re.sub(
            r'(?<!\w)((?:UserName|PasswordToken)= )"(?:\\.|[^"\\])*"', r'\1""', text, flags=re.S)
    return profile, guid


def _profile(root, wanted=None):
    """wanted, else the default profile."""
    base = os.path.join(root, "Save", "LocalProfiles")
    names = _names(base, True)
    if wanted:
        if wanted not in names:
            raise ValueError("that Etterna profile is gone; pick another one")
        return wanted
    try:
        with open(os.path.join(root, "Save", "Preferences.ini"), "rb") as f:
            default = re.search(rb"(?m)^DefaultLocalProfileIDP1=([^\r\n]*)", f.read())
        default = default[1].decode("utf-8", "replace").strip() if default else ""
    except OSError:
        default = ""
    if default in names:
        return default
    if names:
        return min(names)  # the one Etterna's title screen starts on
    raise ValueError("Etterna has no profile yet; start it once")


def _current(edit, profile, keys):
    """One key mode's values, in the shape install() takes. What cannot be read is left out."""
    game, lanes = GAMES[keys]
    values = {"keyCount": keys}

    def take(name, read):
        try:
            value = read()
        except (ValueError, OSError):
            return
        if value is not None:
            values[name] = value

    for name in ("DisplayWidth", "DisplayHeight", "DisplayAspectRatio"):
        take(name, lambda: edit.get(("pref", name)))
    if profile:
        for name, table in CONFIG.items():
            if name != "CurrentWidth":
                take(name, lambda: edit.get(("pc", profile, f"{keys}K" if table else "", name)))
        try:
            speed, reverse, skin = (edit.get(("mod", profile, game, p)) for p in ("speed", "reverse", "noteskin"))
            values["Reverse"] = bool(reverse) and not reverse.startswith("0%")
            if skin:
                values["NoteSkin"] = skin
            if speed:
                kind = "XMod" if speed[-1] in "xX" else speed[0].upper() + "Mod"
                values[kind] = _parse(speed.strip("cCmMxX"))
        except (ValueError, OSError):
            pass

        def judgment():
            path = edit.get(("judgment", edit.guid(profile)))
            return path if path and _judgment_path(path) else None

        take("Judgment", judgment)

    def key(lane):
        # Etterna's own defaults sit in the last slot, behind empty ones
        slots = filter(None, (edit.get(("key", game, f"1_{lane}")) or "").split(":"))
        return next((s[4:] for s in slots if s.startswith("Key_") and s[4:] in KEYS), None)

    take("Keys", lambda: [key(lane) for lane in lanes])
    return values


def info(root, wanted=None):
    result = {"found": bool(root), "folder": root, "running": False, "theme": False,
              "noteskins": {game: [] for game, _ in GAMES.values()}, "can_undo": False, "values": {}, "profiles": []}
    if not root:
        return result
    edit = _Settings(root)
    try:
        current = _profile(root)
    except ValueError:
        current = None
    try:
        profile = _profile(root, wanted)
    except ValueError as error:
        profile, result["problem"] = None, str(error)
    result.update(
        running=running(root),
        profiles=_profiles(root),
        current=current,
        screen=_screen(),
        theme=bool(profile) and os.path.isdir(os.path.join(root, "Themes", "Rebirth")) and os.path.isfile(
            os.path.join(root, "Save", "LocalProfiles", profile, "Rebirth_settings", "playerConfig.lua")),
        noteskins={game: _names(os.path.join(root, "NoteSkins", game), True) for game, _ in GAMES.values()},
        can_undo=os.path.isfile(os.path.join(root, UNDO)),
        values={str(keys): _current(edit, profile, keys) for keys in GAMES})
    return result


def _asset(root, rel):
    """A path inside NoteSkins/, Assets/Judgments/ or Assets/Avatars/."""
    path = inside(root, rel)
    for base in ("NoteSkins", JUDGMENTS, AVATARS):
        top = os.path.normpath(os.path.join(root, base))
        try:
            return inside(top, os.path.relpath(path, top))
        except ValueError:
            pass
    raise ValueError("only NoteSkins, Assets/Judgments and Assets/Avatars can be read")


def read(root, rel):
    """The file's bytes as base64, or None."""
    try:
        with open(_asset(root, rel), "rb") as f:
            return base64.b64encode(f.read()).decode()
    except (ValueError, OSError):
        return None


def listing(root, rel):
    try:
        path = _asset(root, rel)
    except ValueError:
        return {"dirs": [], "files": []}
    return {"dirs": _names(path, True), "files": _names(path, False)}


def _safe_name(name):
    return (bool(name) and not re.search(r'[\\/:*?"<>|\x00-\x1f]', name) and name[0] != "." and name[-1] not in ". "
            and not re.fullmatch(r"(con|prn|aux|nul|com\d|lpt\d)(\..*)?", name, re.I))


def _skin_name(name):
    # Etterna splits its modifiers at spaces and commas
    return isinstance(name, str) and _safe_name(name) and not re.search(r"[\s,&]", name)


def _judgment_path(path):
    return (isinstance(path, str) and path.startswith(JUDGMENTS) and _safe_name(path[len(JUDGMENTS):])
            and path.lower().endswith(".png"))


def _files(root, files, ours=()):
    """{path: bytes} to write, after every file was checked. ours: hashes of the judgement images this app wrote."""
    out, folders, seen = {}, {}, set()
    for item in files:
        rel = str(item["path"])
        parts = rel.split("/")
        judgment = _judgment_path(rel)
        skin = (len(parts) == 4 and parts[0] == "NoteSkins" and parts[1] in ("dance", "kb7") and _skin_name(parts[2])
                and _safe_name(parts[3]) and parts[3].lower().endswith((".png", ".lua", ".ini")))
        if not (judgment or skin) or rel.casefold() in seen:
            raise ValueError(f"not a noteskin or judgement file: {rel}")
        seen.add(rel.casefold())
        data = base64.b64decode(item["data_b64"], validate=True)
        path = os.path.realpath(_asset(root, rel))
        if skin:
            folders[os.path.dirname(path)] = parts[2]
        elif os.path.exists(path):
            with open(path, "rb") as f:
                there = f.read()
            if there == data:
                continue
            if hashlib.sha256(there).hexdigest() not in ours:
                raise ValueError(f"the judgement image \"{parts[-1]}\" was not made by this app; give yours another name")
        out[path] = data
    for folder, name in folders.items():
        if not os.path.isdir(folder) or not os.listdir(folder):
            continue
        try:
            with open(os.path.join(folder, "NoteSkin.lua"), "rb") as f:
                ours = MARKER in f.read()
        except OSError:
            ours = False
        if not ours:
            raise ValueError(f"the noteskin \"{name}\" was not made by this app; give yours another name")
    # NoteSkin.lua first: it marks the folder as ours, should a later file fail
    return dict(sorted(out.items(), key=lambda f: os.path.basename(f[0]).lower() != "noteskin.lua"))


def _check(settings):
    for name, value in settings.items():
        number = type(value) in (int, float) and math.isfinite(value)
        if name in RANGES:
            ok = number and RANGES[name][0] <= value <= RANGES[name][1]
            ok = ok and (name not in ("DisplayWidth", "DisplayHeight", "CMod") or value == int(value))
        elif name in BOOLS:
            ok = isinstance(value, bool)
        elif name == "keyCount":
            ok = type(value) is int and value in GAMES
        elif name == "NoteSkin":
            ok = _skin_name(value)
        elif name == "Judgment":
            ok = _judgment_path(value)
        elif name == "Keys":
            ok = (isinstance(value, list) and len(value) == settings.get("keyCount")
                  and all(k is None or isinstance(k, str) and k in KEYS for k in value)
                  and len(set(filter(None, value))) == len(list(filter(None, value))))
        else:
            ok = False
        if not ok:
            raise ValueError(f"bad value for {name}")
    if ("DisplayWidth" in settings) != ("DisplayHeight" in settings):
        raise ValueError("DisplayWidth and DisplayHeight go together")
    per_mode = {"Keys", "NoteSkin", "Reverse", "CMod", *(n for n, table in CONFIG.items() if table)}
    if per_mode & settings.keys() and "keyCount" not in settings:
        raise ValueError("keyCount is missing")


def _same(a, b):
    if type(a) in (int, float) and type(b) in (int, float):
        return abs(a - b) < 1e-4
    if isinstance(a, str) and isinstance(b, str):
        return a.casefold() == b.casefold()
    return type(a) is type(b) and a == b


def _changes(root, edit, settings, files, profile=None):
    """Applies the settings to edit (profile: None for the default one); returns {id: [old, new]} of what really changed."""
    changes = {}

    def change(sid, new):
        old = edit.get(sid)
        if not _same(old, new):
            edit.set(sid, new)
            changes["|".join(sid)] = [old, new]

    _check(settings)
    keys = settings.get("keyCount")
    game, lanes = GAMES[keys] if keys else (None, [])

    def mine():
        nonlocal profile
        profile = profile or _profile(root)
        return profile

    if "DisplayWidth" in settings:
        ratio = settings["DisplayWidth"] / settings["DisplayHeight"]
        for name in ("DisplayWidth", "DisplayHeight"):
            change(("pref", name), settings[name])
        change(("pref", "DisplayAspectRatio"), round(ratio, 6))
        # Rebirth (720 units tall) rescales X positions saved for another width, which would move the ones written here
        try:
            sid = ("pc", mine(), "", "CurrentWidth")
            if abs(edit.get(sid) - 720 * ratio) > 1:
                change(sid, round(720 * ratio, 6))
        except ValueError:
            pass  # no theme settings yet: nothing to rescale
    for name, table in CONFIG.items():
        if name in settings:
            change(("pc", mine(), f"{keys}K" if table else "", name), settings[name])
    if "CMod" in settings:
        change(("mod", mine(), game, "speed"), f"C{int(settings['CMod'])}")
    if "Reverse" in settings:
        change(("mod", mine(), game, "reverse"), "Reverse" if settings["Reverse"] else None)
    if "NoteSkin" in settings:
        name = settings["NoteSkin"]
        folder = os.path.normcase(os.path.realpath(os.path.join(root, "NoteSkins", game, name)))
        if not os.path.isdir(folder) and folder not in {os.path.normcase(os.path.dirname(p)) for p in files}:
            raise ValueError(f"there is no noteskin \"{name}\"")
        edit.skins[game].add(name.casefold())
        change(("mod", mine(), game, "noteskin"), name)
    if "Judgment" in settings:
        path = os.path.realpath(os.path.join(root, settings["Judgment"]))
        if not os.path.isfile(path) and path not in files:
            raise ValueError("there is no such judgement image")
        change(("judgment", edit.guid(mine())), settings["Judgment"])
    if "Keys" in settings:
        wanted = {f"1_{lane}": f"Key_{k}" for lane, k in zip(lanes, settings["Keys"]) if k}
        taken = set(wanted.values())
        # Etterna gives a key to one button only, the last line read: take ours off every other one
        for line in dict.fromkeys([*wanted, *edit.key_lines(game)]):
            slots = (edit.get(("key", game, line)) or "").split(":")
            first = [wanted[line]] if line in wanted else []
            rest = ["" if s in taken else s for s in slots[len(first):]]
            new = ":".join(first + rest).rstrip(":")
            if new != ":".join(slots).rstrip(":"):
                change(("key", game, line), new)
    return changes


def _unchanged(sid, a, b):
    """Whether Etterna still has what was there. Of a key it refills the last slot, its default, by itself."""
    if sid[0] == "key":
        a, b = (((v or "") + "::").split(":")[:2] for v in (a, b))
    return _same(a, b)


def _old_settings(root):
    try:
        with open(os.path.join(root, UNDO), encoding="utf-8") as f:
            record = json.load(f)
        assert all(isinstance(v, list) and len(v) == 2 for v in record.values())
    except FileNotFoundError:
        return {}
    except (OSError, ValueError, AssertionError, AttributeError, RecursionError):
        raise ValueError(f"{UNDO} can't be read; move it away first") from None
    return record


def _write_all(files):
    """{path: bytes}. Every .part is written before the first file is replaced."""
    parts = []
    try:
        for path, data in files.items():
            os.makedirs(os.path.dirname(path), exist_ok=True)
            parts.append(path + ".part")
            with open(parts[-1], "wb") as f:
                f.write(data)
        for path in files:
            os.replace(path + ".part", path)
    finally:
        for part in parts:
            if os.path.exists(part):
                os.remove(part)


def _closed(root):
    if not root:
        raise ValueError("the Etterna folder was not found")
    if running(root):
        raise ValueError("close Etterna first: it writes its settings back when it closes")


def install(root, files, settings, ours=(), remember=lambda hashes: None, profile=None, new_profile=None):
    """files: [{"path", "data_b64"}]. settings: see _check. Everything is checked before anything is written.
    ours: see _files. remember is told the hashes of the judgement images just before they are written.
    profile: whose settings, None for the default one. new_profile: the name of one to make instead.
    Returns the profile's id, None if it did not matter."""
    _closed(root)
    out = _files(root, files, ours)
    top = os.path.normcase(os.path.realpath(os.path.join(root, JUDGMENTS))) + os.sep
    sheets = [hashlib.sha256(data).hexdigest() for path, data in out.items() if os.path.normcase(path).startswith(top)]
    edit = _Settings(root)
    fresh = ()
    if new_profile is not None:
        fresh = _new_profile(root, edit, new_profile)
        profile = fresh[0]
    elif profile:
        profile = _profile(root, profile)
    changes = _changes(root, edit, settings, out, profile)
    # A new profile has no old settings. An undo leaves it, as it can hold scores by then
    changes = {sid: change for sid, change in changes.items() if sid.split("|")[1] not in fresh}
    if changes:
        record = _old_settings(root)
        for sid, (old, new) in changes.items():
            # The very first old value stays, unless the user has set another one since
            kept = sid in record and _unchanged(tuple(sid.split("|")), old, record[sid][1])
            record[sid] = [record[sid][0] if kept else old, new]
        out[os.path.join(root, UNDO)] = json.dumps(record, indent=1).encode()
    out.update(edit.changed())
    remember(sheets)
    _write_all(out)
    return profile


def _restorable(sid, value):
    """The old settings file is only data: what it holds must be safe to write back."""
    kind = sid[0]
    if not all(re.fullmatch(r"[\w -]*", part) for part in sid[1:]):
        return False
    if kind == "pref" and sid[1:] not in (("DisplayWidth",), ("DisplayHeight",), ("DisplayAspectRatio",)):
        return False
    if kind in ("pref", "pc"):
        return type(value) in (bool, int, float) and (type(value) is bool or math.isfinite(value))
    if kind not in ("mod", "key", "judgment"):
        return False
    unsafe = r'["\\\x00-\x1f]' if kind == "judgment" else r"[\x00-\x1f]"
    return value is None or isinstance(value, str) and not re.search(unsafe, value)


def _setting(sid):
    """The name install() takes: what may be told to the page (an id can hold the profile's Guid)."""
    if sid[0] in ("key", "judgment"):
        return "Keys" if sid[0] == "key" else "Judgment"
    return {"speed": "CMod", "reverse": "Reverse", "noteskin": "NoteSkin"}.get(sid[-1], sid[-1])


def undo(root):
    """Puts the old values back where the current one is still what was written. Returns {"restored", "left"}:
    lists of setting names."""
    _closed(root)
    record = _old_settings(root)
    edit = _Settings(root)
    result = {"restored": [], "left": []}
    for key, (old, new) in record.items():
        sid = tuple(key.split("|"))
        label = _setting(sid)
        try:
            if not _restorable(sid, old):
                raise ValueError("not a setting")
            if sid[0] == "mod" and sid[-1] == "noteskin":
                edit.skins[sid[2]].update(v.casefold() for v in (old, new) if v)
            current = edit.get(sid)
            if _unchanged(sid, current, new):
                edit.set(sid, old)
                result["restored"].append(label)
            elif not _unchanged(sid, current, old):
                result["left"].append(label)
        except (ValueError, KeyError, IndexError, TypeError, AttributeError, OverflowError):  # an unreadable file ends the undo
            result["left"].append(label)
    _write_all(edit.changed())
    result = {name: list(dict.fromkeys(labels)) for name, labels in result.items()}
    try:
        os.remove(os.path.join(root, UNDO))
    except FileNotFoundError:
        pass
    return result
