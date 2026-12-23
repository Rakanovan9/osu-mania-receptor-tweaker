"""Checks desktop/app.py's rules for skin folders, without pywebview: python tests/app_check.py"""

import base64
import json
import os
import sys
import tempfile
import types

picked = None
window = types.SimpleNamespace(create_file_dialog=lambda *a, **k: picked and [picked])
sys.modules["webview"] = types.SimpleNamespace(windows=[window], FOLDER_DIALOG=0)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "desktop"))
import app  # noqa: E402
from app import Api  # noqa: E402

# never the real registry, %APPDATA% or osu! folder
commands, opened = [], []
app._registry_commands = lambda: iter(commands)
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
print("ok")
