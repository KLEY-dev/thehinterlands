"""Run the real portable bytecode with a temporary JVM identity and local Worker."""

import json
import subprocess
import tempfile
import sys
from pathlib import Path
import jpype as j

ROOT = Path(__file__).resolve().parents[1]
j.startJVM(classpath=sys.argv[1:])
C = j.JClass
Platform = C("port.Platform")
g = "com.ackmi.the_hinterlands."
n = g + "networking2."
generator = C("java.security.KeyPairGenerator").getInstance("EC")
generator.initialize(C("java.security.spec.ECGenParameterSpec")("secp256r1"))
key = generator.generateKeyPair()
identity = j.JProxy("port.Platform$Identity", dict(load=lambda: key))
app = Platform.start(identity, Platform())

assert (
    app.GetInstance() == app
    and app.APP_STORE == app.IOS
    and not app.SD_PRESENT().booleanValue()
)
assert app.ainterface.GetAdInterface() is not None
# Call the original create() lifecycle, not render(). Only the drawing batch
# and GDX platform services are stand-ins; no window/GPU on the test host.
Gdx = C("com.badlogic.gdx.Gdx")
save = tempfile.TemporaryDirectory()
File = C("com.badlogic.gdx.files.FileHandle")
Gdx.files = j.JProxy(
    "com.badlogic.gdx.Files",
    dict(
        internal=lambda p: File(str(ROOT / "ios/build/portable/resources" / str(p))),
        local=lambda p: File(str(Path(save.name) / str(p))),
    ),
)
pref = j.JProxy(
    "com.badlogic.gdx.Preferences",
    dict(
        flush=lambda: None,
        **{
            n: lambda k, v: pref
            for n in ("putInteger", "putString", "putBoolean", "putFloat", "putLong")
        },
        getString=lambda k, d="": d,
        getBoolean=lambda k, d=False: j.JBoolean(d),
        getInteger=lambda k, d=0: j.JInt(d),
        getFloat=lambda k, d=0: j.JFloat(d),
        contains=lambda k: False,
        get=lambda: C("java.util.HashMap")()
    ),
)
Gdx.app = j.JProxy(
    "com.badlogic.gdx.Application",
    dict(
        log=lambda *a: None,
        error=print,
        getPreferences=lambda name: pref,
        getType=lambda: C("com.badlogic.gdx.Application$ApplicationType").iOS,
    ),
)
Gdx.graphics = j.JProxy(
    "com.badlogic.gdx.Graphics",
    dict(
        getWidth=lambda: j.JInt(1688),
        getHeight=lambda: j.JInt(780),
        getDensity=lambda: j.JFloat(2),
    ),
)
app.create()
assert (app.SCREEN_WIDTH, app.SCREEN_HEIGHT) == (1688, 780)
print("Game.create() with headless platform passed")
for name, args, expected in [
    ("LiveStock", (1.0, 2.0, 1, 2, -128), (70.4, 70.4, 100)),
    ("Trout", (1.0, 2.0, 2, 2), (105.6, 35.2, 200)),
]:
    mob = C(g + "entities.mobs." + name)(*args)
    assert (round(mob.width, 1), round(mob.height, 1), mob.health) == expected
    print(name, expected)
# Run the shipping constructors with only drop-item lookup stubbed. Compare
# the Worker's body rectangles and HP to the original Java implementations.
eam = C(g + "externalfiles.ExternalAssetManager")()
eam.items_hash_by_name = C("java.util.HashMap")()
for k in ["tar", "tar_mud", "tar_stone", "bat_wing"]:
    eam.items_hash_by_name.put(k, C(g + "externalfiles.Items$Item_2015_30_04")())
boxes = json.loads(
    subprocess.check_output(
        [
            "node",
            "--input-type=module",
            "-e",
            """
import {mobBox, healthFor} from './worker/life.js';
const result=[];
for(let type=-32768;type<=-32765;type++) for(let size=1;size<=3;size++)
    result.push({type,size,...mobBox(type,size),health:healthFor(type,size)});
console.log(JSON.stringify(result));
""",
        ],
        cwd=ROOT,
    )
)
for box in boxes:
    bat = box["type"] == -32767
    name = "EnemyBat" if bat else "EnemyTar"
    mob = C(g + "entities.mobs." + name)(1.0, 2.0, 1, box["size"], box["type"], eam)
    assert (
        abs(mob.width - box["width"]) < 0.001
        and abs(mob.height - box["height"]) < 0.001
    )
    assert mob.health == box["health"] and mob.VelMoveMax() == (2.5 if bat else 2)
    update = C(n + "RegisterClassesForKryo$EnemyUpdateUDP")()
    update.x, update.y = 5, 7
    mob.cloudMove(update)
    update.UpdateEntity(mob)
    assert 1 <= mob.renderx() <= 5 and mob.x == 5 and mob.y == 7
for typ in [-128, -127, -126]:
    animal = C(g + "entities.mobs.LiveStock")(1.0, 2.0, 1, 2, typ)
    assert animal.VelMoveMax() == 2.5 and animal.sneaking
    animal.collision_B = j.JBoolean(True)
    animal.Damage(1, j.JByte(1), 0, 0)
    assert not animal.sneaking and (animal.vel.x, animal.vel.y) == (42, 7)
    for speed in [1, 2, 2.5]:
        animal.ProcessInput(None)
        assert animal.vel.x == speed
        animal.collision_B = j.JBoolean(False)
print("12 enemy body/HP comparisons and three livestock flee checks passed")
initial = C(n + "RegisterClassesForKryo$PlayerInitial")()
initial.name = "Miner"
initial.colors_customization = j.JArray(j.JInt)([123] * 7)
login = C(n + "Auth").sign(
    Platform.login(), j.JArray(j.JByte)(list(range(-16, 16))), initial
)
codec = C(n + "CloudCodec")
packet = str(codec.encode(codec.json(), login))
messages = json.loads(
    subprocess.check_output(
        ["node", "mod/tests/cloud-roundtrip.js"], cwd=ROOT, input=packet.encode()
    )
)
seen = set()
reader = codec.json()
for message in messages:
    kind, body = message.split("\n", 1)
    if kind != "Ready":
        assert codec.decode(reader, kind, body) is not None, kind
        seen.add(kind)
assert {
    "Finished",
    "Bag",
    "PlayerPosInitial",
    "LiveStockSpawned",
    "QuadWithRects",
} <= seen, seen
print("Portable client signed in; decoded", len(messages), "local Worker frames")
