"""Extract the patched server routines and bundled Kryo for isolated JVM tests.
Replace Android, rendering and live network dependencies with minimal stubs.
"""

import sys
from pathlib import Path
import re, shutil

base = Path(sys.argv[1]) / "smali"
test = Path(sys.argv[2]) / "smali"
test.mkdir(parents=True, exist_ok=True)
for x in ["apktool.yml", "AndroidManifest.xml", "resources.arsc"]:
    shutil.copy(base.parent / x, test.parent / x)
g = "com/ackmi/the_hinterlands/"
n = g + "networking2/"
b = "com/ackmi/basics/networking/"
w = g + "world/prebox2d/"
d = "com/badlogic/gdx/"


def source(name):
    return (base / (name + ".smali")).read_text()


def write(name, s):
    p = test / (name + ".smali")
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(s)


def stub(name, fields="", methods="", extra=""):
    s = ".class public L" + name + ";\n.super Ljava/lang/Object;\n"
    if fields or methods:
        orig = source(name)
        for field in fields.split():
            line = re.search(r"^\.field .*?\b" + field + ":(\S+)", orig, re.M)
            assert line, (name, field)
            s += ".field public " + field + ":" + line[1] + "\n"
    s += """.method public constructor <init>()V
 .locals 0
 invoke-direct {p0}, Ljava/lang/Object;-><init>()V
 return-void
.end method
"""
    for m in methods.split():
        s += (
            re.search(r"(?ms)^\.method [^\n]* " + m + r"\(.*?^\.end method", orig)[0]
            + "\n"
        )
    write(name, s + extra)


stub(
    n + "ServerGame",
    "arr_players game_instance server networking_other server_loaded",
    "LoadPlayerQuads SavePlayerQuads LoadServerStuff SaveServerStuff FindPlayerByID",
)
stub(n + "PlayerConnHinterLands", "player conn pendingColor verified challenge issued")
stub(
    g + "entities/PlayerNew",
    "name team device_hashkey paid_version",
    extra=".field public id_byte:B\n.method public GetMinsPlayed()Ljava/lang/Short;\n .locals 1\n const/4 v0, 0x2\n invoke-static {v0}, Ljava/lang/Short;->valueOf(S)Ljava/lang/Short;\n move-result-object v0\n return-object v0\n.end method",
)
stub(g + "ingame/GameInstance", "world")
stub(w + "World_2015_07_26", "name seed biome_current")
stub(w + "Biome2016", "quads_owned_array")
stub(b + "ServerMultiplayerBase$PlayerConnection", "id state")
stub(b + "NetworkingOther", "kryo kryo_lock")
stub(n + "RegisterClassesForKryo$PlayerInitial", "team id device_hashkey name")
stub(
    b + "ServerMultiplayerBase",
    extra="".join(
        ".method public OUT_SendReliable"
        + x
        + ")V\n .locals 0\n return-void\n.end method\n"
        for x in ["ToAll(Ljava/lang/Object;", "(Ljava/lang/Object;B"]
    ),
)
stub(
    "com/ackmi/basics/common/LOG",
    extra="".join(
        ".method public static "
        + x
        + "(Ljava/lang/String;)V\n .locals 0\n return-void\n.end method\n"
        for x in "ds"
    ),
)
stub(
    "com/ackmi/basics/ui/Rectangle2",
    extra=".method public constructor <init>(FFFF)V\n .locals 0\n invoke-direct {p0}, Ljava/lang/Object;-><init>()V\n return-void\n.end method",
)
stub(d + "Gdx", extra=".field public static app:Lcom/badlogic/gdx/Application;")
write(
    d + "Application",
    ".class public interface abstract Lcom/badlogic/gdx/Application;\n.super Ljava/lang/Object;\n.method public abstract getPreferences(Ljava/lang/String;)Lcom/badlogic/gdx/Preferences;\n.end method",
)
for x in [
    n + "Teams",
    n + "Auth",
    n + "Login",
    b + "NetworkingOther$Message",
    n + "RegisterClassesForKryo$NetText2",
    n + "RegisterClassesForKryo$PlayerTeamChange",
    d + "Preferences",
    w + "OwnedQuad$OwnedQuadNetwork",
    w + "OwnedQuad",
    "com/ackmi/basics/common/Vector2Int",
]:
    write(x, source(x))
stub(
    "android/util/Base64",
    extra=""".method public static decode(Ljava/lang/String;I)[B
 .locals 1
 invoke-static {}, Ljava/util/Base64;->getDecoder()Ljava/util/Base64$Decoder;
 move-result-object v0
 invoke-virtual {v0,p0}, Ljava/util/Base64$Decoder;->decode(Ljava/lang/String;)[B
 move-result-object v0
 return-object v0
.end method
.method public static encodeToString([BI)Ljava/lang/String;
 .locals 1
 invoke-static {}, Ljava/util/Base64;->getEncoder()Ljava/util/Base64$Encoder;
 move-result-object v0
 invoke-virtual {v0,p0}, Ljava/util/Base64$Encoder;->encodeToString([B)Ljava/lang/String;
 move-result-object v0
 return-object v0
.end method""",
)
for x in [
    "com/esotericsoftware/kryo",
    "com/esotericsoftware/minlog",
    "com/esotericsoftware/reflectasm",
    "org/objenesis",
]:
    if (base / x).exists():
        shutil.copytree(base / x, test / x, dirs_exist_ok=True)
write(
    n + "RegisterClassesForKryo$QuadOwnedUpdate",
    source(n + "RegisterClassesForKryo$QuadOwnedUpdate"),
)
shutil.copytree(base.parent / "unknown", test.parent / "unknown", dirs_exist_ok=True)

# Exercise the actual client JSON codec and the bundled libGDX serializer, not
# an approximation of the Android wire format. Keep packet data without UI code.
write(n + "CloudCodec", source(n + "CloudCodec"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cloud import SHARED, FROM_HOST, TO_HOST

for packet in (SHARED + " " + FROM_HOST + " " + TO_HOST).split() + [
    "PlayerInitial",
    "PlayerPosInitial",
    "PlayerDisconnect",
    "PlayerUpdateUDP",
    "PlayerUpdateTCP",
    "QuadTreeDef",
    "QuadWithRects",
    "RectangleMaterialNetwork",
    "QuadOwnedDefNetwork",
    "Finished",
    "ServerTime",
    "InventoryAdd",
    "InventoryRemove",
    "QuadOwnClaim",
    "QuadOwnRelease",
    "QuadOwnChangeAccess",
    "TileSetTypeBG",
    "TileSetTypeFG",
    "TileBGToFG",
    "TileFGToBG",
]:
    name = n + "RegisterClassesForKryo$" + packet
    fields = re.findall(r"^\.field public (\w+):", source(name), re.M)
    stub(name, " ".join(fields))
for folder in ["utils", "math", "files"]:
    shutil.copytree(base / d / folder, test / d / folder, dirs_exist_ok=True)
