"""Run 0.449's BiomeCreator offline; the Worker only needs the compressed result.
Requires the same tools/environment as mod/tests/test.sh. Run from repo root.
"""

import base64, json, os, re, shutil, subprocess, sys, tempfile, zlib
from pathlib import Path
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
 sget v1, L{W}BiomeCreator;->extraSeed:I
 add-int/lit16 v1,v1,{449+i}
 int-to-long v1,v1
 invoke-direct {{v0,v1,v2}}, Ljava/util/Random;-><init>(J)V
 return-object v0
.end method
"""
    write(
        W + "BiomeCreator",
        biome.replace(".field spawn_pos:", ".field public spawn_pos:")
        + "\n.field public static extraSeed:I\n",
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
    creator = cls(W + "BiomeCreator")
    maps = {}
    for i in range(33):
        name = f"cloud-{i}" if i else "main"
        creator.extraSeed = i * 100003
        world = creator(name, assets, None)
        maps[name] = snapshot(world, adjust_spawn=bool(i))
    main = maps.pop("main")
    Path("worker/vanilla.js").write_text(
        "// Generated by mod/generate_world.py from 0.449, world name main.\nexport default "
        + json.dumps(main, separators=(",", ":"))
        + ";\n"
    )
    Path("worker/seeds.js").write_text(
        "// Generated by mod/generate_world.py from 0.449. Keep existing seed names stable.\nexport default "
        + json.dumps(maps, separators=(",", ":"))
        + ";\n"
    )


def snapshot(world, adjust_spawn):
    layers = [
        b"".join(bytes(column) for column in layer)
        for layer in (world.tiles_bg, world.tiles)
    ]
    # Preserve the actual AddInOres output, including its region-index depth check.
    trees = [
        [
            int(getattr(t, k))
            for k in "x_tile y_tile type height_tiles height_max age fruit_num fruit_age".split()
        ]
        for t in world.trees
    ]
    for data in layers:
        assert len(data) == 704**2
    # BiomeCreator always returns the same start height, even inside a hill.
    # Keep main unchanged, but start above all player columns on new maps.
    x, y = world.spawn_pos.x, world.spawn_pos.y
    if adjust_spawn:
        col = int(x // 32)
        y = 32 * max(
            len(layers[1][n * 704 : (n + 1) * 704].rstrip(b"\x80"))
            for n in range(col, int((x + 48 - 0.001) // 32) + 1)
        )
    packed = base64.b64encode(zlib.compress(b"".join(layers), 9)).decode()
    return dict(spawn=dict(x=x, y=y), trees=trees, layers=packed)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        generate(Path(tmp))
