"""Run 0.449's BiomeCreator offline; the Worker only needs the compressed result.
Requires the same tools/environment as mod/tests/test.sh. Run from repo root.
"""

import base64, json, os, re, shutil, subprocess, sys, tempfile, zlib
from pathlib import Path
from collections import Counter
import jpype as j

G = "com/ackmi/the_hinterlands/"
W = G + "world/prebox2d/"
B = "com/ackmi/basics/common/"
E = G + "externalfiles/ExternalAssetManager"
T = G + "externalfiles/Tiles$Tile_2015_30_04"
# Tile IDs from the shipped assets/data/bin/tiles.bin, not inventory IDs.
materials = {
    "air": -128,
    "dirt": -127,
    "grass": -126,
    "stone": -125,
    "ore_copper": -120,
    "ore_iron": -119,
    "ore_silver": -118,
    "ore_gold": -117,
    "ore_diamond": -116,
    "sand": -112,
    "water": -100,
    "lava": -99,
}


def extract(decoded, out):
    shutil.copytree(decoded / "unknown", out / "unknown")
    for name in ["apktool.yml", "AndroidManifest.xml", "resources.arsc"]:
        shutil.copy(decoded / name, out / name)

    def read(name):
        return (decoded / "smali" / (name + ".smali")).read_text()

    def write(name, text):
        path = out / "smali" / (name + ".smali")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def stub(name, body):
        write(
            name, f".class public L{name};\n.super Ljava/lang/Object;\n" + body + "\n"
        )

    def method(name, signature):
        return (
            re.search(
                r"(?ms)^\.method [^\n]* " + re.escape(signature) + r".*?^\.end method",
                read(name),
            )[0]
            + "\n"
        )

    biome = read(W + "BiomeCreator")
    biome = biome.replace(
        "const-class v0, B\n",
        "sget-object v0, Ljava/lang/Byte;->TYPE:Ljava/lang/Class;\n",
    )
    # Keep the original Java RNG and every draw, but fix the three wall-clock
    # seeds for ore veins and vegetation so builds reproduce the same map.
    for i, reg in enumerate(["v5", "v1", "v1"]):
        old = f"new-instance {reg}, Ljava/util/Random;\n\n    invoke-direct {{{reg}}}, Ljava/util/Random;-><init>()V"
        assert old in biome
        biome = biome.replace(
            old,
            f"invoke-static {{}}, L{W}BiomeCreator;->rng{i}()Ljava/util/Random;\n    move-result-object {reg}",
            1,
        )
        biome += f"""
.method public static rng{i}()Ljava/util/Random;
 .locals 3
 new-instance v0, Ljava/util/Random;
 const-wide/16 v1, {449+i}
 invoke-direct {{v0,v1,v2}}, Ljava/util/Random;-><init>(J)V
 return-object v0
.end method
"""
    write(
        W + "BiomeCreator",
        biome.replace(".field spawn_pos:", ".field public spawn_pos:"),
    )
    stub(G + "world/Region", method(G + "world/Region", "Noise(I)"))
    stub(G + "world/WorldNew", ".field public static stone_cutoff:I = 15769")
    stub(W + "World_2015_07_26", ".field public static WIDTH_PX:I = 22528")
    stub(W + "WorldCreationStatusNew", "")  # null progress listener
    stub(
        B + "Game",
        ".field public static AMAZON_UNDERGROUND:Z\n.field public static paid:Ljava/lang/Boolean;",
    )
    stub(
        B + "LOG",
        ".method public static d(Ljava/lang/String;)V\n .locals 0\n return-void\n.end method",
    )
    write(B + "Vector2Int", read(B + "Vector2Int"))
    stub(
        G + "TheHinterLandsConstants",
        ".method public static GetTileHeight()I\n .locals 1\n const/16 v0,32\n return v0\n.end method",
    )
    stub(
        "com/badlogic/gdx/math/Vector2",
        """.field public x:F
.field public y:F
.method public constructor <init>(FF)V
 .locals 0
 invoke-direct {p0}, Ljava/lang/Object;-><init>()V
 iput p1,p0,Lcom/badlogic/gdx/math/Vector2;->x:F
 iput p2,p0,Lcom/badlogic/gdx/math/Vector2;->y:F
 return-void
.end method""",
    )
    stub(
        T,
        f""".field public id:B
.method public constructor <init>(B)V
 .locals 0
 invoke-direct {{p0}},Ljava/lang/Object;-><init>()V
 iput-byte p1,p0,L{T};->id:B
 return-void
.end method
.method public GetId()B
 .locals 1
 iget-byte v0,p0,L{T};->id:B
 return v0
.end method""",
    )
    assets = f""".field public lookup:Ljava/util/HashMap;
.method public constructor <init>()V
 .locals 1
 invoke-direct {{p0}},Ljava/lang/Object;-><init>()V
 new-instance v0,Ljava/util/HashMap;
 invoke-direct {{v0}},Ljava/util/HashMap;-><init>()V
 iput-object v0,p0,L{E};->lookup:Ljava/util/HashMap;
 return-void
.end method
.method public GetTileByName(Ljava/lang/String;)L{T};
 .locals 1
 iget-object v0,p0,L{E};->lookup:Ljava/util/HashMap;
 invoke-virtual {{v0,p1}},Ljava/util/HashMap;->get(Ljava/lang/Object;)Ljava/lang/Object;
 move-result-object v0
 check-cast v0,L{T};
 return-object v0
.end method
"""
    for name in ["air", "dirt", "water"]:
        assets += f""".method public Get{name.title()}()L{T};
 .locals 1
 const-string v0,"{name}"
 invoke-virtual {{p0,v0}},L{E};->GetTileByName(Ljava/lang/String;)L{T};
 move-result-object v0
 return-object v0
.end method
"""
    stub(E, assets)
    # Keep the tree constructor's plant/fruit adjustments, omit rendering and item lookup.
    tree = G + "entities/Tree"
    fields = "\n".join(
        line
        for line in read(tree).splitlines()
        if line.startswith(".field") and "Lcom/" not in line
    )
    code = "".join(
        method(tree, m)
        for m in ["<clinit>()", "<init>(IIBBBBB)", "IsPlant(", "SetPlantHeight("]
    )
    code = re.sub(
        r"    invoke-virtual \{p0\}, L[^;]+;->SetUpEverythingTreeGives\(\)V", "", code
    )
    code += f""".method public SetHeight(Ljava/lang/Byte;)V
 .locals 0
 iput-object p1,p0,L{tree};->height_tiles:Ljava/lang/Byte;
 return-void
.end method"""
    stub(tree, fields + "\n" + code)


def deepen_diamonds(background, foreground, depth_px):
    # AddInOres compares regionY * 32 to ore_diamond_min_depth, then places
    # ore at regionY * 22 tiles. Correct only the out-of-band veins so the
    # original RNG sequence, trees, caves and all other ores stay unchanged.
    side, cell = 704, 22
    limit = depth_px // 32
    diamond = materials["ore_diamond"] & 255
    stone = materials["stone"] & 255
    tiles = bytearray(foreground)
    veins = {}
    for pos, tile in enumerate(tiles):
        if tile == diamond:
            x, y = divmod(pos, side)
            veins.setdefault((x // cell, y // cell), []).append(pos)
    for (col, row), vein in veins.items():
        if all(pos % side < limit for pos in vein):
            continue
        # Search from a reproducible deep region, preferring the same column.
        # Keep the entire vein together and never fill caves or replace ore.
        rows = range(1, limit // cell)
        for offset in range(side // cell):
            x = (col + offset) % (side // cell)
            for step in range(len(rows)):
                y = rows[(row + step) % len(rows)]
                delta = ((x - col) * side + y - row) * cell
                if all(
                    tiles[i + delta] == background[i + delta] == stone for i in vein
                ):
                    for i in vein:
                        tiles[i] = background[i]
                        tiles[i + delta] = diamond
                    break
            else:
                continue
            break
        else:
            raise ValueError("No deep stone for diamond vein")
    assert tiles.count(diamond) == foreground.count(diamond)
    return bytes(tiles)


def generate(tmp):
    apk = ["java", "-jar", os.environ["APKTOOL"]]
    original = Path("mod/input/original.bin")
    decoded = tmp / "decoded"
    out = tmp / "fixture"
    out.mkdir()
    subprocess.run([*apk, "d", "-r", original, "-o", decoded], check=True)
    extract(decoded, out)
    subprocess.run([*apk, "b", out, "-o", tmp / "map.apk"], check=True)
    subprocess.run(
        [
            sys.executable,
            "-m",
            "enjarify.main",
            "--fast",
            tmp / "map.apk",
            "-o",
            tmp / "map.jar",
        ],
        check=True,
    )
    j.startJVM(classpath=[str(tmp / "map.jar")])
    cls = lambda name: j.JClass(name.replace("/", "."))
    assets = cls(E)()
    for name, value in materials.items():
        assets.lookup.put(name, cls(T)(value))
    world = cls(W + "BiomeCreator")("main", assets, None)
    layers = [
        b"".join(bytes(column) for column in layer)
        for layer in (world.tiles_bg, world.tiles)
    ]
    layers[1] = deepen_diamonds(*layers, world.ore_diamond_min_depth)
    trees = [
        [
            int(getattr(t, k))
            for k in "x_tile y_tile type height_tiles height_max age fruit_num fruit_age".split()
        ]
        for t in world.trees
    ]
    for data in layers:
        print(len(data), Counter(n - 256 if n > 127 else n for n in data))
        assert len(data) == 704**2
    print("trees", len(trees), "spawn", world.spawn_pos.x, world.spawn_pos.y)
    packed = base64.b64encode(zlib.compress(b"".join(layers), 9)).decode()
    meta = dict(
        spawn=dict(x=world.spawn_pos.x, y=world.spawn_pos.y), trees=trees, layers=packed
    )
    Path("worker/vanilla.js").write_text(
        "// Generated by mod/generate_world.py from 0.449, world name main.\nexport default "
        + json.dumps(meta, separators=(",", ":"))
        + ";\n"
    )


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        generate(Path(tmp))
