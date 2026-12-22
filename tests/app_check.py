"""Checks desktop/app.py's rule for skin folders, without pywebview: python tests/app_check.py"""

import base64
import os
import sys
import tempfile
import types

picked = None
window = types.SimpleNamespace(create_file_dialog=lambda *a, **k: picked and [picked])
sys.modules["webview"] = types.SimpleNamespace(windows=[window], FOLDER_DIALOG=0)
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "desktop"))
from app import Api  # noqa: E402


def refused(call):
    try:
        call()
    except ValueError:
        return True
    return False


with tempfile.TemporaryDirectory() as root:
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
    assert refused(lambda: api.write_file(a["id"], "../b/k.png", data))
    assert refused(lambda: api.write_file(99, "k.png", data))
print("ok")
