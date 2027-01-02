"""Checks desktop/app.py's rules for skin folders, without pywebview: python tests/app_check.py"""

import base64
import json
import os
import re
import sys
import tempfile
import types

try:
    from webview.util import parse_file_type
except ImportError:
    def parse_file_type(file_type):
        m = re.search(r"^([\w ]+)\((\*(?:\.(?:\w+|\*))*(?:;\*\.\w+)*)\)$", file_type)
        if not m:
            raise ValueError(f"{file_type} is not a valid file filter")
        return m.group(1).rstrip(), m.group(2)

picked = None


def _fake_dialog(*a, file_types=(), **k):
    for f in file_types:
        parse_file_type(f)
    return picked and [picked]


window = types.SimpleNamespace(create_file_dialog=_fake_dialog)
sys.modules["webview"] = types.SimpleNamespace(windows=[window], FOLDER_DIALOG=0, SAVE_DIALOG=1)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "desktop"))
import app  # noqa: E402
import etterna  # noqa: E402
from app import Api  # noqa: E402

# never the real registry, %APPDATA% or osu! folder
commands, opened = [], []
app._registry_commands = lambda: iter(commands)
etterna.PLACES = []  # never a real Etterna either
os.startfile = opened.append
os.environ["USERNAME"] = "tester"


def refused(call):
    try:
        call()
    except ValueError:
        return True
    return False


def put(path, text=""):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


def make_skin(folder, name, time=None):
    path = os.path.join(folder, name)
    put(os.path.join(path, "skin.ini"))
    if time:
        os.utime(os.path.join(path, "skin.ini"), (time, time))
        os.utime(path, (time, time))


with tempfile.TemporaryDirectory() as root:
    os.environ["APPDATA"] = os.path.join(root, "appdata")
    app.SKINS_DIR = os.path.join(root, "none")
    for name in ("a", "b", "empty"):
        os.mkdir(os.path.join(root, name))
    for name in ("a", "b"):
        open(os.path.join(root, name, "skin.ini"), "w").close()

    api = Api()
    data = base64.b64encode(b"x").decode()
    assert api.pick_skin() is None
    picked = os.path.join(root, "a")
    a = api.pick_skin()
    assert a["name"] == "a"
    picked = os.path.join(root, "empty")
    assert api.pick_skin() is False
    picked = os.path.join(root, "b")
    b = api.pick_skin()
    api.write_file(a["id"], "k.png", data)  # opened before b: still goes to a
    assert os.path.isfile(os.path.join(root, "a", "k.png"))
    assert not os.path.exists(os.path.join(root, "b", "k.png"))
    assert api.read_file(a["id"], "k.png") == data
    assert api.read_file(b["id"], "k.png") is None
    assert api.read_file(b["id"], "../a/k.png") is None
    assert api.read_file(b["id"], "Q:/k.png") is None
    # A write that fails (here: a full disk) keeps the old file and leaves nothing behind
    def full(*args):
        raise OSError("disk full")
    keep, os.replace = os.replace, full
    try:
        api.write_file(a["id"], "k.png", base64.b64encode(b"new").decode())
        raise SystemExit("the failed write went unnoticed")
    except OSError:
        pass
    os.replace = keep
    assert api.read_file(a["id"], "k.png") == data
    assert sorted(os.listdir(os.path.join(root, "a"))) == ["k.png", "skin.ini"]
    # A network path in a skin.ini is refused without contacting the server
    real, asked = os.path.realpath, []
    os.path.realpath = lambda p, **k: asked.append(str(p)) or real(p, **k)
    for path in ("//server/share/k.png", r"\\server\share\k.png", r"\\?\UNC\server\share\k.png"):
        assert api.read_file(b["id"], path) is None
    os.path.realpath = real
    assert not [p for p in asked if "server" in p]
    assert refused(lambda: api.write_file(a["id"], "../b/k.png", data))
    assert refused(lambda: api.write_file(99, "k.png", data))
    # save_file passes valid pywebview file filters for .osk, .zip and .png
    picked = None
    assert api.save_file("skin.osk", data) is None
    for filename in ("skin.osk", "skin.zip", "note.png"):
        out = os.path.join(root, filename)
        picked = out
        assert api.save_file(filename, data) == out
        with open(out, "rb") as f:
            assert f.read() == b"x"

with tempfile.TemporaryDirectory() as root:
    root = os.path.realpath(root)
    os.environ["APPDATA"] = os.path.join(root, "appdata")
    settings = os.path.join(root, "appdata", "Receptor Fixer", "settings.json")
    default = os.path.join(root, "local", "osu!", "Skins")
    installed = os.path.join(root, "Program Files", "osu!")
    registered = os.path.join(installed, "Skins")
    chosen = os.path.join(root, "chosen")
    app.SKINS_DIR = default

    assert Api().skins_info() == {"folder": None, "found": False, "current": None, "skins": []}

    # listing and order: the newer of the folder's and skin.ini's time, newest first
    make_skin(default, "Old", 1000)
    make_skin(default, "New", 3000)
    make_skin(default, "Mid", 1000)
    os.utime(os.path.join(default, "Mid", "skin.ini"), (2000, 2000))
    os.mkdir(os.path.join(default, "no ini"))
    info = Api().skins_info()
    assert info["folder"] == default and info["found"] and info["current"] is None
    assert info["skins"] == [{"name": n, "time": t} for n, t in (("New", 3000000), ("Mid", 2000000), ("Old", 1000000))]

    # current skin, and nothing else from the .cfg
    cfg = os.path.join(root, "local", "osu!", "osu!.tester.cfg")
    put(cfg, "Username = someone\nPassword = hunter2\nSkinX = Old\nSkin = mID\n")
    info = Api().skins_info()
    assert info["current"] == "Mid" and "hunter2" not in json.dumps(info)
    for text in ("Password = hunter2\n", "Skin = gone\n"):
        put(cfg, text)
        assert Api().skins_info()["current"] is None

    # lookup order: saved choice, registry (quoted or not), default
    make_skin(registered, "Reg")
    exe = os.path.join(installed, "osu!.exe")
    for command in (f'"{exe}" "%1"', f'{exe} "%1"'):
        commands[:] = [r'"Q:\gone\osu!.exe" "%1"', command]
        assert Api().skins_info()["folder"] == registered, command
    for damaged in ("{", "[]", "{}", '{"skins_folder": 5}'):
        put(settings, damaged)
        assert Api().skins_info()["folder"] == registered, damaged
    make_skin(chosen, "Picked")
    put(settings, json.dumps({"skins_folder": chosen}))
    assert Api().skins_info()["folder"] == chosen
    put(settings, json.dumps({"skins_folder": os.path.join(root, "gone")}))
    assert Api().skins_info()["folder"] == registered

    # choosing a folder
    os.remove(settings)
    api = Api()
    picked = None
    assert api.choose_skins_folder() is None
    picked = os.path.join(default, "no ini")
    assert api.choose_skins_folder() is False and not os.path.exists(settings)
    picked = os.path.dirname(default)  # the osu! folder itself
    assert api.choose_skins_folder()["folder"] == default
    assert Api().skins_info()["folder"] == default  # remembered, and ahead of the registry
    os.environ["APPDATA"] = cfg  # a file: nothing can be saved under it
    picked = chosen
    assert api.choose_skins_folder()["folder"] == chosen == api.skins_info()["folder"]
    os.environ["APPDATA"] = os.path.join(root, "appdata")

    # opening by name
    api = Api()  # the default folder is the saved choice
    for bad in ("..", ".", "", "no ini", "new", "New/", "New\\..", "..\\Skins\\New", "Q:", "Q:\\New",
                os.path.join(default, "New"), None, 5, ["New"]):
        assert api.open_skin(bad) is False, bad
    skin = api.open_skin("New")
    assert skin["name"] == "New" and api.open_skin("Old")["id"] != skin["id"]
    top = os.path.join(default, "New")

    # backups
    assert api.list_backups(skin["id"]) == [] == api.list_backups(99)
    stamp = "2026-12-22 21-35-10"
    for name in (stamp, stamp + " (2)", stamp + " (10)", "2026-12-21 23-59-59", "other"):
        put(os.path.join(top, "_receptor backup", name, "k.png"))
    put(os.path.join(top, "_receptor backup", stamp, "sub", "k2.png"))
    os.mkdir(os.path.join(top, "_receptor backup", "2026-12-23 00-00-00"))
    backups = api.list_backups(skin["id"])
    assert [b["dir"].split("/")[1] for b in backups] == [stamp + " (10)", stamp + " (2)", stamp, "2026-12-21 23-59-59"]
    assert backups[2] == {"dir": "_receptor backup/" + stamp, "files": ["k.png", "sub/k2.png"]}

    # file times
    os.utime(os.path.join(top, "skin.ini"), (5, 5))
    rels = ["skin.ini", "nope.png", "../Old/skin.ini", "Q:/k.png", "_receptor backup"]
    assert api.file_times(skin["id"], rels) == dict(zip(rels, (5000, None, None, None, None)))
    assert api.file_times(99, ["skin.ini"]) == {"skin.ini": None}

    # Explorer: folders inside the skin only
    assert api.show_in_folder(skin["id"]) is True and opened.pop() == top + os.sep
    assert api.show_in_folder(skin["id"], "_receptor backup/" + stamp) is True and opened.pop().endswith(stamp + os.sep)
    for bad in ("skin.ini", "..", "../Old", "gone", "Q:/", root):
        assert api.show_in_folder(skin["id"], bad) is False, bad
    assert api.show_in_folder(99) is False and not opened


# ---- Etterna's settings, on a made-up install ----
SECRETS = ("sekrit-user", "sekrit-token", "sekrit-osu", "sekrit-xml", "sekrit-pref")
CONFIG = """return {
  BPMDisplay= true, ComboLabel= true, ConvertedAspectRatio= true, CurrentHeight= 720,
  CurrentWidth= 960, ReceptorSize= 100, UserName= "sekrit-user", PasswordToken= "sekrit-token",
  GameplayXYCoordinates= {
    ["4K"]= {ComboX= 30, ComboY= -12.5, JudgmentX= 0, JudgmentY= -40, NoteFieldX= 0, NoteFieldY= 0},
    ["7K"]= {ComboX= 30, ComboY= -12.5, JudgmentX= 0, JudgmentY= -40, NoteFieldX= 0, NoteFieldY= 0}},
  GameplaySizes= {
    ["4K"]= {ComboZoom= 0.6, NoteFieldSpacing= 0, ScreenZoom= 1},
    ["7K"]= {ComboZoom= 0.6, NoteFieldSpacing= 0}}}"""
PREFS = ("[Options]\nDefaultLocalProfileIDP1=\nDisplayAspectRatio=1.333333\nDisplayHeight=768\nDisplayWidth=1024\n"
         "LastSeenInputDevices=sekrit-pref\n")
XML = ("<?xml version=\"1.0\" encoding=\"UTF-8\" ?>\n<Stats>\n\t<GeneralData>\n\t\t<DisplayName>Tom &amp; Jo</DisplayName>\n"
       "\t\t<LastPlayedMachineGuid>sekrit-xml</LastPlayedMachineGuid>\n"
       "\t\t<Guid>0123abcd</Guid>\n\t\t<DefaultModifiers>\n\t\t\t<dance>C800, Overhead, default</dance>\n"
       "\t\t</DefaultModifiers>\n\t</GeneralData>\n\t<SongScores><Guid>ffff</Guid></SongScores>\n</Stats>\n")
KEYMAPS = ("[dance]\n1_Down=::Key_x\n1_Left=::Key_z\n1_Right=::Key_period\n1_Select=::Key_/\n1_Up=::Key_comma\n"
           "2_Left=::Key_KP 4\n\n")
CFG = ("Password = sekrit-osu\nUsername = sekrit-user\nToken = sekrit-token\nSkin = New\nManiaSpeed = 30\nWidth = 1280\n"
       "Height = 720\nFullscreen = 0\nManiaLayouts4K = Z C OemComma OemQuestion\nManiaLayoutSelected4K = 0\n")


def put_bytes(path, text, eol="\r\n"):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(text.replace("\n", eol).encode())


def tree(folder):
    """{relative path: bytes} of every file."""
    found = {}
    for d, _, names in os.walk(folder):
        for name in names:
            with open(os.path.join(d, name), "rb") as f:
                found[os.path.relpath(os.path.join(d, name), folder).replace("\\", "/")] = f.read()
    return found


def b64(text):
    return base64.b64encode(text.encode()).decode()


def quiet(value):
    text = json.dumps(value)
    assert not [s for s in SECRETS if s in text], text
    return value


def fails(call, part):
    try:
        call()
    except ValueError as error:
        quiet(str(error))
        assert part in str(error), error
        return
    raise SystemExit(f"not refused: {part}")


with tempfile.TemporaryDirectory() as root:
    root = os.path.realpath(root)
    os.environ["APPDATA"] = os.path.join(root, "appdata")
    game = os.path.join(root, "Etterna")
    profile = os.path.join(game, "Save", "LocalProfiles", "00000000")
    config = os.path.join(profile, "Rebirth_settings", "playerConfig.lua")
    xml = os.path.join(profile, "Etterna.xml")
    assets = os.path.join(game, "Save", "Rebirth_settings", "assetsConfig.lua")
    prefs = os.path.join(game, "Save", "Preferences.ini")
    keymaps = os.path.join(game, "Save", "Keymaps.ini")
    put(os.path.join(game, "Program", "Etterna.exe"))
    put(os.path.join(game, "Themes", "Rebirth", "ThemeInfo.ini"))
    put(os.path.join(game, "NoteSkins", "dance", "default", "NoteSkin.lua"), "return {}")
    put(os.path.join(game, "NoteSkins", "kb7", "default", "NoteSkin.lua"), "return {}")
    put(os.path.join(game, "Assets", "Judgments", "default 1x6 (Doubleres).png"), "d")
    put_bytes(config, CONFIG, "\n")
    put_bytes(prefs, PREFS)
    put_bytes(xml, XML)
    put_bytes(keymaps, KEYMAPS)
    put_bytes(assets, 'return {\n  judgment= {default= "Assets/Judgments/default 1x6 (Doubleres).png"}}', "\n")
    osu = os.path.join(root, "osu!")
    make_skin(os.path.join(osu, "Skins"), "New")
    put(os.path.join(osu, "osu!.tester.cfg"), CFG)
    app.SKINS_DIR = os.path.join(osu, "Skins")

    real_running = etterna.running
    api = Api()
    assert api.osu_settings() == {"ManiaSpeed": "30", "Width": "1280", "Height": "720", "Fullscreen": "0",
                                  "ManiaLayouts4K": "Z C OemComma OemQuestion"}
    assert api.etterna_info()["found"] is False and api.etterna_list("NoteSkins") == {"dirs": [], "files": []}
    fails(lambda: api.etterna_install([], {}), "not found")
    picked = None
    assert api.choose_etterna_folder() is None
    picked = osu
    assert api.choose_etterna_folder() is False
    picked = game
    info = quiet(api.choose_etterna_folder())
    assert info["found"] and info["theme"] and not info["running"] and not info["can_undo"] and info["folder"] == game
    assert Api().etterna_info()["folder"] == game and Api().skins_info()["found"]  # both choices are kept
    assert info["screen"] is None or len(info["screen"]) == 2 and min(info["screen"]) >= 240, info["screen"]
    assert info["noteskins"] == {"dance": ["default"], "kb7": ["default"]}
    assert info["values"]["4"] == {
        "keyCount": 4, "DisplayWidth": 1024, "DisplayHeight": 768, "DisplayAspectRatio": 1.333333,
        "ReceptorSize": 100, "ComboLabel": True, "NoteFieldX": 0, "NoteFieldY": 0, "JudgmentX": 0, "JudgmentY": -40,
        "ComboX": 30, "ComboY": -12.5, "NoteFieldSpacing": 0, "ComboZoom": 0.6, "ScreenZoom": 1, "Reverse": False, "CMod": 800,
        "NoteSkin": "default", "Keys": ["z", "x", "comma", "period"]}
    assert info["values"]["7"]["Keys"] == [None] * 7 and "CMod" not in info["values"]["7"]

    # reading: only noteskins and judgements
    assert api.etterna_list("NoteSkins/dance") == {"dirs": ["default"], "files": []}
    assert api.etterna_read("NoteSkins/dance/default/NoteSkin.lua") == b64("return {}")
    assert api.etterna_read("Assets/Judgments/default 1x6 (Doubleres).png") == b64("d")
    for bad in ("Save/Preferences.ini", "NoteSkins/../Save/Preferences.ini", "../osu!/osu!.tester.cfg", config,
                "Assets/Judgments/../../Save/Keymaps.ini", "//server/share/x", r"\\server\share\x", "Q:/x"):
        assert api.etterna_read(bad) is None and api.etterna_list(bad) == {"dirs": [], "files": []}, bad

    skin = "NoteSkins/dance/mine/"
    files = [{"path": skin + "NoteSkin.lua", "data_b64": b64("-- One image per lane and part: x\n")},
             {"path": skin + "Left Tap Note (doubleres).png", "data_b64": b64("png")},
             {"path": "Assets/Judgments/osu 1x6.png", "data_b64": b64("j")}]
    wanted = {"keyCount": 4, "DisplayWidth": 1600, "DisplayHeight": 900, "ReceptorSize": 109, "ComboLabel": False,
              "NoteFieldX": 2.5, "NoteFieldY": 20.11, "NoteFieldSpacing": 0, "JudgmentX": 0, "JudgmentY": -75,
              "ComboX": 24, "ComboY": -98.5, "ComboZoom": 0.838, "ScreenZoom": 0.666667, "CMod": 903, "Reverse": True, "NoteSkin": "mine",
              "Keys": ["z", "c", "comma", "/"], "Judgment": "Assets/Judgments/osu 1x6.png"}
    before = tree(game)

    # everything that must be refused leaves every file as it was
    etterna.running = lambda folder: True
    fails(lambda: api.etterna_install(files, wanted), "close Etterna")
    fails(api.etterna_undo, "close Etterna")
    etterna.running = lambda folder: False
    for path in ("Save/Keymaps.ini", "NoteSkins/dance/x.lua", "NoteSkins/pump/a/b.png", "NoteSkins/dance/a/b.exe",
                 "NoteSkins/dance/../x/b.png", "NoteSkins/dance/a./b.png", "NoteSkins/dance/a b/c.png",
                 "Assets/Judgments/a.lua", "Assets/Judgments/../a.png", "C:/x.png", "NoteSkins/dance/con/a.png"):
        fails(lambda: api.etterna_install([{"path": path, "data_b64": b64("x")}], {}), "not a noteskin")
    fails(lambda: api.etterna_install([{"path": "NoteSkins/dance/default/x.png", "data_b64": b64("x")}], {}), "not made by")
    fails(lambda: api.etterna_install([{"path": "Assets/Judgments/default 1x6 (Doubleres).png", "data_b64": b64("x")}], {}),
          "not made by this app")
    for name, value in (("ReceptorSize", "109"), ("ReceptorSize", True), ("NoteFieldY", float("nan")), ("CMod", 9.5),
                        ("ComboLabel", 0), ("NoteSkin", "a, C9999"), ("NoteSkin", "gone"), ("Keys", ["z", "z", "c", "v"]),
                        ("Keys", ["z", "c", "v", "\n[x]"]), ("Judgment", 'Assets/Judgments/a".png'), ("UserName", "x"),
                        ("DisplayWidth", 5), ("ScreenZoom", 1.5), ("ScreenZoom", 0), ("keyCount", 5)):
        try:
            api.etterna_install(files, {**wanted, name: value})
            raise SystemExit(f"not refused: {name}={value!r}")
        except ValueError:
            pass
    assert tree(game) == before
    for broken in (CONFIG.replace('ComboY= -12.5, ', ""), CONFIG.replace("ReceptorSize= 100", "ReceptorSize= 1, ReceptorSize= 2")):
        put_bytes(config, broken, "\n")
        missing = tree(game)
        fails(lambda: api.etterna_install(files, wanted), "exactly once")
        assert tree(game) == missing
    put_bytes(config, CONFIG, "\n")

    api.etterna_install(files, wanted)
    info = quiet(api.etterna_info())
    assert info["can_undo"] and info["values"]["4"] == {**wanted, "DisplayAspectRatio": 1.777778}
    assert info["values"]["7"]["ReceptorSize"] == 109 and info["values"]["7"]["NoteFieldY"] == 0
    after = tree(game)
    assert not [n for n in after if n.endswith(".part")]
    assert b"CurrentWidth= 1280" in after["Save/LocalProfiles/00000000/Rebirth_settings/playerConfig.lua"]
    assert b"<dance>C903, Reverse, Overhead, mine</dance>" in after["Save/LocalProfiles/00000000/Etterna.xml"]
    # Etterna gives a key to one button: ours took "/" from Select
    assert after["Save/Keymaps.ini"].split(b"\r\n")[1:6] == [
        b"1_Down=Key_c::Key_x", b"1_Left=Key_z", b"1_Right=Key_/::Key_period", b"1_Select=", b"1_Up=Key_comma"]
    for name, data in after.items():
        if name.endswith("old settings.json"):
            quiet(data.decode())

    # a judgement image this app wrote, and nothing changed since, can be replaced; anything else is refused
    sheet = os.path.join(game, "Assets", "Judgments", "osu 1x6.png")
    newer = [{"path": "Assets/Judgments/osu 1x6.png", "data_b64": b64("j2")}]
    api.etterna_install(newer, {})
    assert tree(game)["Assets/Judgments/osu 1x6.png"] == b"j2"
    Api().etterna_install([{**newer[0], "data_b64": b64("j3")}], {})  # remembered between launches
    put_bytes(sheet, "edited by hand")
    fails(lambda: api.etterna_install(newer, {}), "not made by this app")
    assert tree(game)["Assets/Judgments/osu 1x6.png"] == b"edited by hand"
    put_bytes(sheet, "j")

    # a second install keeps the first old values; undo brings every settings file back byte for byte
    api.etterna_install(files, {**wanted, "ReceptorSize": 120, "CMod": 800})
    result = quiet(api.etterna_undo())
    assert result["left"] == [] and {"ReceptorSize", "Keys", "Judgment", "NoteSkin"} <= set(result["restored"]), result
    assert "0123abcd" not in json.dumps(result)
    restored = tree(game)
    assert {n: d for n, d in restored.items() if n in before} == before
    assert sorted(set(restored) - set(before)) == sorted(f["path"] for f in files)  # they stay
    assert api.etterna_undo() == {"restored": [], "left": []}

    # what was changed afterwards is left alone, and said
    api.etterna_install([], {"keyCount": 4, "ReceptorSize": 109, "CMod": 903})
    text = tree(game)["Save/LocalProfiles/00000000/Rebirth_settings/playerConfig.lua"].decode()
    put_bytes(config, text.replace("ReceptorSize= 109", "ReceptorSize= 130"), "\n")
    assert api.etterna_undo() == {"restored": ["CMod"], "left": ["ReceptorSize"]}
    assert b"ReceptorSize= 130" in tree(game)["Save/LocalProfiles/00000000/Rebirth_settings/playerConfig.lua"]
    put_bytes(config, CONFIG, "\n")

    # tuned between two setups: undo brings the tuned value back
    tuned = {"keyCount": 4, "ReceptorSize": 109}
    api.etterna_install([], tuned)
    put_bytes(config, CONFIG.replace("ReceptorSize= 100", "ReceptorSize= 87"), "\n")
    api.etterna_install([], {**tuned, "ReceptorSize": 120})
    # a file that can't be read ends an undo before anything is written; the next one works
    real_open = open
    def locked(path, *args, **kw):
        if str(path).endswith("playerConfig.lua"):
            raise PermissionError(13, "locked")
        return real_open(path, *args, **kw)
    etterna.open = locked
    try:
        api.etterna_undo()
        raise SystemExit("undo without playerConfig.lua")
    except PermissionError:
        pass
    del etterna.open
    assert api.etterna_undo() == {"restored": ["ReceptorSize"], "left": []}
    assert b"ReceptorSize= 87" in tree(game)["Save/LocalProfiles/00000000/Rebirth_settings/playerConfig.lua"]
    put_bytes(config, CONFIG, "\n")

    # Etterna refills a key's last slot with its default: still undone. "Left=X, Down=C" were the user's own.
    own = KEYMAPS.replace("1_Down=::Key_x", "1_Down=Key_c").replace("1_Left=::Key_z", "1_Left=Key_x::Key_z")
    put_bytes(keymaps, own)
    api.etterna_install([], {"keyCount": 4, "Keys": ["d", "f", "j", "k"]})
    put_bytes(keymaps, tree(game)["Save/Keymaps.ini"].decode().replace("\r\n", "\n").replace("1_Down=Key_f\n", "1_Down=Key_f::Key_x\n"))
    assert api.etterna_undo() == {"restored": ["Keys"], "left": []}
    assert tree(game)["Save/Keymaps.ini"].decode().replace("\r\n", "\n") == own
    put_bytes(keymaps, KEYMAPS)

    # a noteskin name with a quote, as Etterna writes it
    put(os.path.join(game, "NoteSkins", "dance", "bob's", "NoteSkin.lua"), "return {}")
    put_bytes(xml, XML.replace("Overhead, default", "Overhead, bob&apos;s"))
    before = tree(game)
    assert api.etterna_info()["values"]["4"]["NoteSkin"] == "bob's"
    api.etterna_install([], {"keyCount": 4, "CMod": 500})
    assert b"<dance>C500, Overhead, bob&apos;s</dance>" in tree(game)["Save/LocalProfiles/00000000/Etterna.xml"]
    api.etterna_undo()
    assert tree(game) == before
    put_bytes(xml, XML)

    # a setup that failed half way: its judgement image is still known as ours
    broken = etterna._write_all
    def half(out):
        broken({p: d for p, d in out.items() if p.endswith(".png")})
        raise PermissionError(13, "read-only")
    etterna._write_all = half
    try:
        api.etterna_install([{"path": "Assets/Judgments/half 1x6.png", "data_b64": b64("a")}], {"keyCount": 4, "CMod": 500})
        raise SystemExit("half a setup passed")
    except PermissionError:
        etterna._write_all = broken
    api.etterna_install([{"path": "Assets/Judgments/half 1x6.png", "data_b64": b64("b")}], {})
    assert tree(game)["Assets/Judgments/half 1x6.png"] == b"b"

    # a damaged or tampered undo file writes nothing it should not
    record = os.path.join(game, etterna.UNDO)
    put_bytes(prefs, PREFS + "Other=5\n")
    before = tree(game)
    put(record, json.dumps({"pref|Other": [7, 5], "pref|DisplayWidth": [10 ** 400, 1024]}))
    assert api.etterna_undo() == {"restored": [], "left": ["Other", "DisplayWidth"]} and tree(game) == before
    put(record, "[" * 100000)
    fails(api.etterna_undo, "can't be read")
    os.remove(record)
    put_bytes(prefs, PREFS)

    # a chosen folder that is gone is not swapped for another Etterna
    etterna.PLACES.append(game)
    assert etterna.find(None) == game and etterna.find(os.path.join(root, "unplugged")) is None
    etterna.PLACES.remove(game)

    # 7K on an Etterna that never had 7K keys or modifiers, nor a picked judgement
    put_bytes(xml, XML.replace("<DefaultModifiers>\n\t\t\t<dance>C800, Overhead, default</dance>\n\t\t</DefaultModifiers>",
                               "<DefaultModifiers/>"))
    os.remove(assets)
    before = tree(game)
    seven = {"keyCount": 7, "CMod": 700, "Reverse": True, "NoteSkin": "default", "Keys": ["s", "d", "f", None, "j", "k", "l"],
             "Judgment": "Assets/Judgments/osu 1x6.png"}
    api.etterna_install([], seven)
    now = quiet(api.etterna_info())["values"]["7"]
    assert {k: now[k] for k in seven} == seven
    assert b"[kb7]\r\n1_Key1=Key_s\r\n1_Key2=Key_d\r\n" in tree(game)["Save/Keymaps.ini"]
    assert api.etterna_undo()["left"] == []
    restored = tree(game)
    assert restored["Save/LocalProfiles/00000000/Etterna.xml"] == before["Save/LocalProfiles/00000000/Etterna.xml"]
    assert restored["Save/Keymaps.ini"] == before["Save/Keymaps.ini"] + b"[kb7]\r\n"
    assert restored["Save/Rebirth_settings/assetsConfig.lua"] == b"return {judgment= {}}"

    # several profiles: the default one, else the first, as on Etterna's title screen
    put_bytes(os.path.join(game, "Save", "LocalProfiles", "00000001", "Etterna.xml"), XML)
    assert "problem" not in quiet(api.etterna_info()) and api.etterna_info()["current"] == "00000000"
    put_bytes(prefs, PREFS.replace("IDP1=", "IDP1=00000000"))
    api.etterna_install([], {"keyCount": 4, "CMod": 500})
    assert api.etterna_info()["values"]["4"]["CMod"] == 500

    assert api.etterna_undo()["left"] == []

    # another profile by its id; a new one by a name that is not taken yet
    put_bytes(xml, XML)
    values = lambda p=None: quiet(api.etterna_info(p))["values"]["4"]
    assert [p["name"] for p in api.etterna_info()["profiles"]] == ["Tom & Jo"] * 2
    assert api.etterna_install([], {"keyCount": 4, "CMod": 600}, "00000001") == "00000001"
    assert (values()["CMod"], values("00000001")["CMod"]) == (800, 600)
    assert api.etterna_undo()["left"] == [] and values("00000001")["CMod"] == 800
    for bad in ("00000009", "..", "../LocalProfiles/00000000"):
        fails(lambda: api.etterna_install([], {"keyCount": 4, "CMod": 500}, bad), "gone")
    for bad in ("", " ", "a\nb", "x" * 65, 5):
        fails(lambda: api.etterna_install([], {"keyCount": 4, "CMod": 500}, None, bad), "name")
    put_bytes(assets, "return {judgment= {}}")
    before = tree(game)
    mine = {"keyCount": 4, "CMod": 650, "ReceptorSize": 90, "ScreenZoom": 0.5, "NoteSkin": "default", "Judgment": "Assets/Judgments/osu 1x6.png"}
    assert api.etterna_install([], mine, None, "Skin <1> & 2") == "00000002"
    now = tree(game)
    assert {k: values("00000002")[k] for k in mine} == mine and values()["CMod"] == 800
    assert api.etterna_info()["profiles"][2] == {
        "id": "00000002", "name": "Skin <1> & 2", "plays": 0, "arrows": 0, "seconds": 0, "rating": 0,
        "avatar": "Assets/Avatars/_fallback.png", "noteskin": "default"}
    # what the title screen shows; a renamed profile has its name in Editable.ini
    put_bytes(xml, XML.replace("<Guid>0123abcd", "<NumTotalSongsPlayed>3</NumTotalSongsPlayed><TotalTapsAndHolds>1234</TotalTapsAndHolds>"
                               "<TotalSessionSeconds>3725</TotalSessionSeconds><PlayerRating>21.5</PlayerRating><Guid>0123abcd"))
    put(os.path.join(profile, "Editable.ini"), "[Editable]\nDisplayName=Renamed\nLastUsedHighScoreName=\n")
    put(os.path.join(game, "Assets", "Avatars", "me.png"), "avatar")
    for entry, avatar in (('["0123abcd"]= "Assets/Avatars/me.png"', "me.png"), ('0123abcd= "Assets/Avatars/me.png"', "me.png"),
                          ('["0123abcd"]= "Save/Preferences.ini"', "_fallback.png")):
        put(assets, 'return {avatar= {default= "x", ' + entry + '}, judgment= {}}')
        first = quiet(api.etterna_info())["profiles"][0]
        assert first == {"id": "00000000", "name": "Renamed", "plays": 3, "arrows": 1234, "seconds": 3725, "rating": 21.5,
                         "avatar": "Assets/Avatars/" + avatar, "noteskin": "default"}, first
    assert api.etterna_read("Assets/Avatars/me.png") == b64("avatar")
    assert api.etterna_read("Assets/Avatars/../../Save/Preferences.ini") is None
    changed = {p for p in now if now[p] != before.get(p)}
    new = "Save/LocalProfiles/00000002/"
    assert changed == {new + "Etterna.xml", new + "Rebirth_settings/playerConfig.lua", "Save/Rebirth_settings/assetsConfig.lua"}, changed
    text = b"".join(now[p] for p in now if p.startswith(new)).decode()
    assert "Overhead" in text and "0123abcd" not in text  # the modifiers, not the Guid
    quiet(text)  # nor the login
    assert api.etterna_info()["can_undo"] is False
    assert api.etterna_install([], {"keyCount": 4, "CMod": 700, "DisplayWidth": 1600, "DisplayHeight": 900}, "00000002") == "00000002"
    fails(lambda: api.etterna_install([], {"keyCount": 4, "CMod": 500}, None, "skin <1> & 2"), "already")
    assert api.etterna_undo()["left"] == [] and values("00000002")["CMod"] == 650

    # the real process check: this Python runs from its own folder, nothing from the made-up one
    etterna.running = real_running
    assert real_running(sys.base_prefix) is True and real_running(game) is False
    with open(os.path.join(root, "osu!", "osu!.tester.cfg"), encoding="utf-8") as f:
        assert f.read() == CFG

# ---- App version, install_osu_skin, clone_osu_skin ----
assert Api().app_version() == app.APP_VERSION
assert app.APP_VERSION in app.APP_TITLE

with tempfile.TemporaryDirectory() as root:
    root = os.path.realpath(root)
    os.environ["APPDATA"] = os.path.join(root, "appdata")
    skins_dir = os.path.join(root, "osu!", "Skins")
    app.SKINS_DIR = os.path.join(root, "missing")
    api = Api()

    # missing Skins folder
    fails(lambda: api.install_osu_skin("My Skin", [{"path": "skin.ini", "data_b64": b64("x")}]), "not found")

    # point to valid Skins folder
    make_skin(skins_dir, "Existing")
    put(os.path.join(skins_dir, "Existing", "note.png"), "orig")
    put(os.path.join(skins_dir, "Existing", "sub", "keep.png"), "keep")
    put(os.path.join(skins_dir, "Existing", app.BACKUP_DIR, "2026-01-01 00-00-00", "old.png"), "bak")
    app.SKINS_DIR = skins_dir
    api = Api()

    # valid install (with nested file and trimmed name)
    res = api.install_osu_skin("  New Skin  ", [
        {"path": "skin.ini", "data_b64": b64("[General]\nName: New\n")},
        {"path": "notes/hit.png", "data_b64": b64("pngdata")},
    ])
    assert res == {"folder": os.path.join(skins_dir, "New Skin"), "name": "New Skin"}
    assert tree(res["folder"]) == {"skin.ini": b"[General]\nName: New\n", "notes/hit.png": b"pngdata"}
    assert not [n for n in os.listdir(skins_dir) if n.startswith(".receptor-fixer-tmp-")]

    # duplicate name (case-insensitive)
    for dup in ("existing", "EXISTING", "new skin"):
        fails(lambda: api.install_osu_skin(dup, [{"path": "skin.ini", "data_b64": b64("x")}]), "already exists")

    # bad / reserved / traversal skin names
    for bad in ("", "   ", "a" * 81, "bad<name", "bad>name", "bad:name", 'bad"name', "bad/name", "bad\\name",
                "bad|name", "bad?name", "bad*name", "ctrl\x07name", "ctrl\nname", "del\x7fname",
                ".", "..", ".hidden", "trailing.", "CON", "prn", "Aux", "nul", "COM1", "com9", "lpt1", "LPT9",
                "NUL.txt", "con.skin", None, 123, ["skin"]):
        fails(lambda: api.install_osu_skin(bad, [{"path": "skin.ini", "data_b64": b64("x")}]), "bad skin name")

    # bad file lists, path traversal, duplicates, and cleanup
    assert refused(lambda: api.install_osu_skin("Empty", []))
    assert refused(lambda: api.install_osu_skin("BadList", "not-a-list"))
    assert refused(lambda: api.install_osu_skin("BadEntry", [{"path": "skin.ini"}]))
    assert refused(lambda: api.install_osu_skin("BadB64", [{"path": "skin.ini", "data_b64": "!!!"}]))
    for bad_path in ("", ".", "../Existing/skin.ini", "a/../../escape.png", "/abs.png", "C:/abs.png",
                     "//server/share/x.png", r"\\server\share\x.png", "bad\x00.png"):
        assert refused(lambda: api.install_osu_skin("Traversal", [
            {"path": "skin.ini", "data_b64": b64("ok")},
            {"path": bad_path, "data_b64": b64("nope")},
        ])), bad_path
    assert refused(lambda: api.install_osu_skin("DupFiles", [
        {"path": "sub/a.png", "data_b64": b64("1")},
        {"path": r"SUB\A.PNG", "data_b64": b64("2")},
    ]))
    assert sorted(os.listdir(skins_dir)) == ["Existing", "New Skin"]

    # cleanup when os.rename fails
    real_rename = os.rename
    def boom(*args):
        raise OSError("rename failed")
    os.rename = boom
    try:
        api.install_osu_skin("WillFail", [{"path": "skin.ini", "data_b64": b64("x")}])
        raise SystemExit("failed rename went unnoticed")
    except OSError:
        pass
    os.rename = real_rename
    assert sorted(os.listdir(skins_dir)) == ["Existing", "New Skin"]

    # clone_osu_skin: rejects invalid skin id, duplicate name, bad override path
    opened_skin = api.open_skin("Existing")
    fails(lambda: api.clone_osu_skin(999, "Copy", []), "no skin folder open")
    fails(lambda: api.clone_osu_skin(opened_skin["id"], "existing", []), "already exists")
    fails(lambda: api.clone_osu_skin(opened_skin["id"], "CON", []), "bad skin name")
    assert refused(lambda: api.clone_osu_skin(opened_skin["id"], "BadOverride", [
        {"path": "../New Skin/skin.ini", "data_b64": b64("x")}
    ]))
    assert sorted(os.listdir(skins_dir)) == ["Existing", "New Skin"]

    # clone_osu_skin: copies all files except _receptor backup, applies overrides (replace + nested)
    cloned = api.clone_osu_skin(opened_skin["id"], "Existing (Small)", [
        {"path": "skin.ini", "data_b64": b64("[General]\nName: Small\n")},
        {"path": "note.png", "data_b64": b64("small-note")},
        {"path": "extra/nested.png", "data_b64": b64("nested")},
    ])
    assert cloned == {"folder": os.path.join(skins_dir, "Existing (Small)"), "name": "Existing (Small)"}
    assert tree(cloned["folder"]) == {
        "skin.ini": b"[General]\nName: Small\n",
        "note.png": b"small-note",
        "sub/keep.png": b"keep",
        "extra/nested.png": b"nested",
    }
    assert tree(os.path.join(skins_dir, "Existing"))["note.png"] == b"orig"  # source untouched
    assert not [n for n in os.listdir(skins_dir) if n.startswith(".receptor-fixer-tmp-")]

    # clone_osu_skin cleanup on rename failure
    os.rename = boom
    try:
        api.clone_osu_skin(opened_skin["id"], "CloneFail", [{"path": "skin.ini", "data_b64": b64("x")}])
        raise SystemExit("failed clone rename went unnoticed")
    except OSError:
        pass
    os.rename = real_rename
    assert sorted(os.listdir(skins_dir)) == ["Existing", "Existing (Small)", "New Skin"]

    # clone_osu_skin falls back to dirname(src) when _skins_folder() returns None
    standalone_parent = os.path.join(root, "standalone")
    make_skin(standalone_parent, "Solo")
    put(os.path.join(standalone_parent, "Solo", app.BACKUP_DIR, "2026-01-01 00-00-00", "b.png"), "bak")
    picked = os.path.join(standalone_parent, "Solo")
    solo = api.pick_skin()
    app.SKINS_DIR = os.path.join(root, "gone")
    api_no_skins = Api()
    api_no_skins._skins = dict(api._skins)
    solo_clone = api_no_skins.clone_osu_skin(solo["id"], "Solo Copy", [{"path": "skin.ini", "data_b64": b64("solo")}])
    assert solo_clone == {"folder": os.path.join(standalone_parent, "Solo Copy"), "name": "Solo Copy"}
    assert tree(solo_clone["folder"]) == {"skin.ini": b"solo"}

# without WebView2: a question instead of a window Internet Explorer shows broken
winforms = types.SimpleNamespace(renderer="mshtml")
sys.modules["webview.platforms"] = types.SimpleNamespace(winforms=winforms)
asked, opened = [], []
app.os.startfile = opened.append
for answer in (6, 7):  # yes, no
    app.ctypes = types.SimpleNamespace(windll=types.SimpleNamespace(user32=types.SimpleNamespace(
        MessageBoxW=lambda *a: asked.append(a) or answer)))
    app.main()  # returns without a window
assert len(asked) == 2 and opened == [app.WEBVIEW2]
winforms.renderer = "edgechromium"
assert app._webview2_ready() and len(asked) == 2
print("ok")
