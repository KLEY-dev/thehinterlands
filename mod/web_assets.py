"""Refresh browser sprites/sounds and item metadata from the pinned APK and catalog."""

import json
from pathlib import Path
import re
from zipfile import ZipFile

out = Path("web/client")
base = "assets/assets/atlases/800x480/in_game/"
with ZipFile("mod/input/original.bin") as apk:
    atlas = {}
    for page, body in enumerate(
        apk.read(base + "in_game.atlas").decode().strip().split("\n\n")
    ):
        lines = body.splitlines()
        (out / f"{page}.png").write_bytes(apk.read(base + lines[0]))
        for i in range(5, len(lines), 7):
            assert "false" in lines[i + 1]
            atlas.setdefault(
                lines[i],
                [page]
                + list(map(int, re.findall(r"\d+", lines[i + 2] + lines[i + 3]))),
            )
    for sound in [
        "jump_player",
        "mining_stone",
        "placing_dirt",
        "damage_player_m",
        "chopping",
        "collectable_collected",
        "damage_tar",
    ]:
        (out / f"{sound}.mp3").write_bytes(
            apk.read("assets/assets/sounds/" + sound + ".mp3")
        )
items = re.findall(r"  (\[.*?\]), // (\w+)", Path("worker/catalog.js").read_text())
assert len(items) == 214
(out / "data.json").write_text(
    json.dumps(
        dict(atlas=atlas, items=[[name, *json.loads(row)] for row, name in items]),
        separators=(",", ":"),
    )
)
