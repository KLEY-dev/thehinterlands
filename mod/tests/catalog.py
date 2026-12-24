"""Extract the server catalog using the fixture's original Kryo and item fields."""

import json, zipfile
from pathlib import Path
import jpype as j


def items_table():
    C = j.JClass
    items = C("com.ackmi.the_hinterlands.externalfiles.Items$Item_2015_30_04")
    with zipfile.ZipFile("mod/input/original.bin") as apk:
        raw = apk.read("assets/assets/data/bin/items.bin")
    stream = C("com.esotericsoftware.kryo.io.Input")(j.JArray(j.JByte)(raw))
    return C("com.esotericsoftware.kryo.Kryo")().readObject(
        stream, j.JArray(items).class_
    )


def catalog():
    data = items_table()
    ids = {str(it.name): it.id + 32768 for it in data}
    lines = [
        "// 0.449 items.bin via mod/tests/catalog.py. Indexed by signed ID + 32768.",
        "// cost, armor spot, type, food byproduct, station, yield, ingredient/count pairs",
        "export default [",
    ]
    for index, it in enumerate(data):
        assert index == it.id + 32768
        row = [
            int(it.cost),
            int(it.armor_equip_spot),
            int(it.type),
            ids.get(str(it.food_gives_str), 0),
            int(it.crafting_req_tool),
            int(it.crafting_num_makes),
        ]
        for key, num in zip(
            it.crafting_items_req_str or [], it.crafting_num_req or [], strict=True
        ):
            row.extend([ids[str(key)], int(num)])
        lines.append("  " + json.dumps(row) + ", // " + str(it.name))
    return "\n".join(lines + ["];", ""])


if __name__ == "__main__":
    import sys

    j.startJVM(classpath=[sys.argv[1]])
    Path("worker/catalog.js").write_text(catalog())
