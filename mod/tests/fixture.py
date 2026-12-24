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


def stub(name, fields="", methods="", extra="", parent="java/lang/Object"):
    s = f".class public L{name};\n.super L{parent};\n"
    if fields or methods:
        orig = source(name)
        for field in fields.split():
            line = re.search(
                r"^\.field .*?\b" + re.escape(field) + ":(\S+)", orig, re.M
            )
            assert line, (name, field)
            s += ".field public " + field + ":" + line[1] + "\n"
    s += f""".method public constructor <init>()V
 .locals 0
 invoke-direct {{p0}}, L{parent};-><init>()V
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
stub(w + "World_2015_07_26", "name seed biome_current")
stub(w + "Biome2016", "quads_owned_array")
stub(b + "ServerMultiplayerBase$PlayerConnection", "id state")
stub(
    b + "NetworkingOther",
    "kryo kryo_lock",
    extra=".field public static ID_EVERYONE_OR_SERVER:B\n",
)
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
stub(d + "Gdx", extra=".field public static app:Lcom/badlogic/gdx/Application;")
write(
    d + "Application",
    ".class public interface abstract Lcom/badlogic/gdx/Application;\n.super Ljava/lang/Object;\n.method public abstract getPreferences(Ljava/lang/String;)Lcom/badlogic/gdx/Preferences;\n.end method",
)
for x in [
    n + "Teams",
    n + "Auth",
    n + "Login",
    n + "Join",
    n + "Look",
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


# Run both sides of combat through the shipped network handlers. Retain actual
# damage, shields, armor subtraction, invincibility, death and score logic.
# Only skip graphics, equipment lookup, achievements and network I/O.
def routine(name, signature):
    return (
        re.search(
            r"(?ms)^\.method public " + re.escape(signature) + r".*?^\.end method",
            source(name),
        )[0]
        + "\n"
    )


player = g + "entities/PlayerNew"
helper = n + "ClientNetworkHelper"
packet = n + "RegisterClassesForKryo$"
for kind in [
    "PlayerPVPDamage",
    "PlayerPushed",
    "PlayerDied",
    "PlayerStats",
    "ProjectileSpawn",
    "ProjectileRemove",
    "NetTextPM",
]:
    write(packet + kind, source(packet + kind))

stub(g + "ingame/GameInstance", "world players", "FindPlayerByID")
stub(g + "ingame/GameScreen", "my_char")
stub(
    "com/ackmi/basics/common/Game",
    extra=""".field public static GAME_PLAY_TYPE:Ljava/lang/Byte;
.field public static GAME_PLAY_CREATIVE:Ljava/lang/Byte;
.field public static RequestInterstitial:Ljava/lang/Boolean;
.field public static ainterface:Lcom/ackmi/basics/common/Interface;
""",
)
write(
    "com/ackmi/basics/common/Interface",
    """.class public interface abstract Lcom/ackmi/basics/common/Interface;
.super Ljava/lang/Object;
.method public abstract UnlockAchive(I)V
.end method
""",
)
stub(
    b + "ClientMultiplayerBase",
    extra=f""".field public sent:Ljava/util/ArrayList;
.method public OUT_SendReliable(Ljava/lang/Object;B)V
 .locals 1
 iget-object v0,p0,L{b}ClientMultiplayerBase;->sent:Ljava/util/ArrayList;
 invoke-virtual {{v0,p1}},Ljava/util/ArrayList;->add(Ljava/lang/Object;)Z
 return-void
.end method
""",
)


# Capture stats just before floating damage text is drawn, and stop after
# updating the two score counters but before refreshing the social window.
def through(code, anchor):
    assert code.count(anchor) == 1, anchor
    return code[: code.index(anchor) + len(anchor)]


stats = (
    through(routine(player, "SendOutStatChange()V"), "->OUT_PlayerStats(BSBB)V")
    + "\n :cond_6\n return-void\n.end method\n"
)
score = (
    through(
        routine(helper, "IN_PlayerDied("), f"iput-short v5, v2, L{player};->kills:S"
    )
    + "\n :cond_0\n :cond_9\n return-void\n.end method\n"
)
remove = (
    through(
        routine(helper, "OUT_ProjectileRemove("),
        "->OUT_SendReliable(Ljava/lang/Object;B)V",
    )
    + "\n return-void\n.end method\n"
)
stub(
    helper,
    "my_char client game_instance game_screen",
    "IN_PvPDamage IN_PlayerPushed IN_PlayerTeamChanged OUT_PlayerPVPDamage OUT_PlayerStats OUT_PlayerPushed OUT_ProjectileSpawn OUT_TextPM",
    score + remove + routine(helper, "OUT_PlayerDied(L"),
)
# Include inherited fields referenced via PlayerNew without pulling in the
# Android physics/rendering class hierarchy.
methods = (
    routine(player, "Damage(IB)V")
    + routine(player, "DamageByPlayer(")
    + routine(player, "static weaponDamage(")
    + routine(player, "swordSold(")
    + routine(player, "GetTotalDamage(")
    + routine(player, "SetAlive()V")
    + routine(player, "SetSpawn(FF)V")
    + routine(player, "TeleportToSpawn()V")
    + stats
    + routine(player, "bagRequest(")
    + routine(player, "bagChanges(")
    + routine(player, "bagSlot(")
    + routine(player, "applyBag(")
)
fields = set(re.findall(r"L" + player + r";->(\w+:[^\s]+)", methods))
fields.difference_update(["x:F", "y:F"])  # inherited from Rectangle2
fields.update(["blocked:Z", "kills:S", "deaths:S", "id_byte:B"])
extra = "".join(
    ".field public "
    + ("static " if field.split(":")[0].isupper() else "")
    + field
    + "\n"
    for field in sorted(fields)
)
extra += f""".method public GetName()Ljava/lang/String;
 .locals 1
 iget-object v0,p0,L{player};->name:Ljava/lang/String;
 return-object v0
.end method
.method public GetTotalArmor()V
 .locals 0
 return-void
.end method
.method public GetMinsPlayed()Ljava/lang/Short;
 .locals 1
 const/4 v0, 0x2
 invoke-static {{v0}}, Ljava/lang/Short;->valueOf(S)Ljava/lang/Short;
 move-result-object v0
 return-object v0
.end method
"""
asset = g + "externalfiles/Items$Item_2015_30_04"
extra += f""".method public SetItemHeld(L{asset};)V
 .locals 0
 iput-object p1,p0,L{player};->item_held:L{asset};
 return-void
.end method
"""
# Retain the enemy update packet, attack branch of Draw, Spine listener,
# hitbox and the player's actual hit-to-damage path. No GL renderer needed.
rect = "com/ackmi/basics/ui/Rectangle2"
entity = g + "entities/EntityNew"
enemy = g + "entities/mobs/Enemy"
tar = enemy + "Tar"
stub(
    rect,
    methods="OverlapsEither",
    extra=".method public constructor <init>(FFFF)V\n .locals 0\n invoke-direct {p0}, Ljava/lang/Object;-><init>()V\n return-void\n.end method"
    + "\n"
    + "".join(f".field public {key}:F\n" for key in ["x", "y", "width", "height"]),
)
stub(
    entity,
    fields="stunned stunned_timer stunned_delay damaged_now",
    methods="Stunned",
    extra=""".field public state:B
.field public health:S
.field public dir:B
.field public vel:Lcom/badlogic/gdx/math/Vector2;
.field public collision_B:Ljava/lang/Boolean;
""" + "".join(f".method public {button}Stop()V\n .locals 0\n return-void\n.end method\n" for button in ("Left", "Right", "Up")),
    parent=rect,
)
stub(packet + "EnemyUpdateTCP", "id_entity state health", "UpdateEntity")
# Pull the damage initialization from the client-side Enemy constructor.
ctor = (
    source(enemy)
    .split(".method public constructor <init>(FFBBL", 1)[1]
    .split(".end method", 1)[0]
)
end = ctor.index(f"iput v4, p0, L{enemy};->damage:I")
init = ctor[ctor.rindex("const/16 v4,", 0, end) : ctor.index("\n", end)]
# Reuse the velocity constant from ObjectPhysical20's static initializer.
physics = source(g + "physics/ObjectPhysical20")
end_vel = physics.index("->VEL_PLAYER_DAMAGED:F")
velocity = physics[physics.rindex("const/high16 v0,", 0, end_vel):].splitlines()[0]
stub(
    enemy,
    "rect_attack hit_a_player damage attack_dist_x ANIM_ATTACKING x_dam y_dam motion",
    "HitPlayer UpdateAttackBox Damage cloudMove renderx rendery",
    extra=f""".field public static VEL_PLAYER_DAMAGED:F
.method public initDamage()V
 .locals 5
 {init}
 {velocity}
 sput v0, L{enemy};->VEL_PLAYER_DAMAGED:F
 return-void
.end method
""",
    parent=entity,
)
draw = routine(tar, "Draw(Lcom/badlogic/gdx/graphics/g2d/PolygonSpriteBatch;")
start = draw.index(f"iget-byte v0, p0, L{tar};->state:B")
select = draw[start : draw.index(f"iget-object v0, p0, L{tar};->anim_state:", start)]
stub(
    tar,
    extra=f""".field public curr_anim:I
.field public anim_time:F
.method public selectAttack(IIL{player};)V
 .locals 7
 {select}
 :cond_1
 :cond_3
 return-void
.end method
""",
    parent=enemy,
)
stub(tar + "$1", "this$0", "event")
stub("com/esotericsoftware/spine/EventData", "name")
stub("com/esotericsoftware/spine/Event", "data", "getData")
update = routine(player, "UpdateOnClient(")
start = update.index(f"invoke-virtual {{v3, v0}}, L{enemy};->HitPlayer")
hit = update[start : update.index("\n    :cond_5\n", start)]
extra += f""".method public contact(L{enemy};)V
 .locals 5
 move-object v0, p0
 move-object v3, p1
 {hit}
 :cond_5
 return-void
.end method
"""
stub(
    player, "name team device_hashkey paid_version", extra=extra + methods, parent=rect
)

# Decode the original Kryo item table without creating rendering resources.
stub(g + "ui/StoreUI", methods="packSize packPrice resale")
asset_fields = re.findall(r"^\.field public (\w+):(\S+)", source(asset), re.M)
stub(
    asset,
    " ".join(k for k, v in asset_fields),
    extra=".field public skeleton_scale_last:F\n",
)
for k, desc in asset_fields:
    if desc.lstrip("[").startswith("Lcom/"):
        name = desc.lstrip("[")[1:-1]
        if name != asset:
            stub(name)
stub(d + "graphics/Color", "a b g r")

for packet in ["Bag", "BagAction"]:
    write(n + packet, source(n + packet))
stub(g + "externalfiles/ExternalAssetManager", "items_hash", "GetItem")
stub(
    g + "entities/Collectable",
    methods="SetVelocityInit",
    extra=".field public vel:Lcom/badlogic/gdx/math/Vector2;\n",
)
stub(g + "externalfiles/Items", extra=".field public static HANDS_BOTH:B\n")
stub(g + "tools/InventoryItems", "item_nums item_count", "SetBoth")
stub(
    n + "Cloud",
    extra=f""".field public sent:Ljava/lang/Object;
.method public send(Ljava/lang/Object;)V
 .locals 0
 iput-object p1,p0,L{n}Cloud;->sent:Ljava/lang/Object;
 return-void
.end method
""",
)

# Actual server-row constructor and status application, with no network or GL.
menu = g + "ui/newmenus/server_list/"
write(menu + "ServerInfo", source(menu + "ServerInfo"))
status = g + "CloudStatus"
stub(
    status,
    extra=""".field public online:I
.field public capacity:I
.field public ping:I
.field public locked:Z
.field public done:Z
.method public start()V
 .locals 0
 return-void
.end method
""",
)
browser = menu + "ServerList"
stub(
    browser,
    "servers_info2 bookmark status server_updated",
    "addCloud pollCloud",
    extra="""
.method public ShowServers(Ljava/lang/Boolean;)V
 .locals 0
 return-void
.end method
""",
)
write(
    browser,
    (test / (browser + ".smali"))
    .read_text()
    .replace(".method private ", ".method public "),
)
# Run the original dimension and health calculations without Spine setup.
stub(
    g + "TheHinterLandsConstants",
    extra="""
.method public static GetTileHeight()I
 .locals 1
 const/16 v0, 32
 return v0
.end method
""",
)
for kind in ("LiveStock", "Trout"):
    name = g + "entities/mobs/" + kind
    defaults = routine(name, "SetDefaults()V")
    stop = defaults.index("->health_max:S")
    defaults = defaults[: defaults.index("\n", stop)] + "\n return-void\n.end method\n"
    sizes = "size" if kind == "LiveStock" else "size_x size_y"
    stub(
        name,
        sizes + " size_pos scale_draw motion",
        "cloudMove renderx rendery",
        parent=entity,
        extra="""
.field public width_tiles:I
.field public height_tiles:I
.field public health_max:S
.field public static HEALTHS:[S
""" + defaults,
    )
    path = test / (name + ".smali")
    path.write_text(path.read_text().replace(".method private ", ".method public "))
