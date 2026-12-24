"""Exercise translated mod bytecode against in-memory preferences."""

import sys
from catalog import catalog, items_table
from backup import backup
from pathlib import Path
import json
import subprocess
import jpype as j

j.startJVM(classpath=sys.argv[1:])
C = j.JClass
g = "com.ackmi.the_hinterlands."
n = g + "networking2."
b = "com.ackmi.basics.networking."
w = g + "world.prebox2d."
d = "com.badlogic.gdx."
files = {}


def prefs(key):
    data = files.setdefault(str(key), {})

    def put(k, v):
        data[str(k)] = v
        return proxy

    proxy = j.JProxy(
        d + "Preferences",
        dict(
            clear=data.clear,
            getInteger=lambda k: j.JInt(data.get(str(k), 0)),
            getString=lambda k: data.get(str(k), ""),
            putString=put,
            putInteger=put,
            flush=lambda: None,
        ),
    )
    return proxy


C(d + "Gdx").app = j.JProxy(d + "Application", dict(getPreferences=prefs))
T = C(n + "Teams")
Q = C(w + "OwnedQuad")


def world(name="world"):
    s = C(n + "ServerGame")()
    s.arr_players = C("java.util.ArrayList")()
    s.server = C(b + "ServerMultiplayerBase")()
    s.game_instance = C(g + "ingame.GameInstance")()
    m = s.game_instance.world = C(w + "World_2015_07_26")()
    m.name = name
    m.seed = 3
    m.biome_current = C(w + "Biome2016")()
    m.biome_current.quads_owned_array = j.JArray(Q, 2)(
        [[Q(1.0, 1.0, 1.0, 1.0, x, y) for y in range(2)] for x in range(3)]
    )
    return s


def player(s, id, key):
    c = C(n + "PlayerConnHinterLands")()
    c.verified = True
    c.player = C(g + "entities.PlayerNew")()
    c.player.id_byte = id
    c.player.device_hashkey = key
    c.player.name = key
    c.conn = C(b + "ServerMultiplayerBase$PlayerConnection")()
    c.conn.id = id
    s.arr_players.add(c)
    p = C(n + "RegisterClassesForKryo$PlayerInitial")()
    p.team = 6
    T.restore(s, c, p)
    assert p.team == int(c.player.team)
    return c


s = world()
a = player(s, 1, "Alpha")
u = player(s, 2, "Beta")
v = player(s, 3, "Gamma")
assert a.player.team == 0
T.request(s, a, j.JByte(4))
assert a.player.team == 4
T.request(s, u, j.JByte(4))
assert u.player.team == 0 and u.pendingColor == 4
assert not T.command(s, v, "Hi")
u.player.name = "Blue Fox"
assert T.command(s, v, "/accept Blue Fox")
assert u.player.team == 0
assert T.command(s, a, "/accept 2")
assert u.player.team == 0 and u.pendingColor == 4
v.player.name = "blue fox"
assert T.command(s, a, "/accept Blue Fox")
assert u.player.team == 0 and u.pendingColor == 4
v.player.name = "Gamma"
assert T.command(s, a, "/deny Blue Fox")
assert u.pendingColor == 0
T.request(s, u, j.JByte(4))
T.command(s, a, "/accept   blue FOX ")
assert u.player.team == 4 and u.pendingColor == 0
s = world()
u = player(s, 8, "Beta")
assert u.player.team == 4
v = player(s, 1, "Gamma")
T.request(s, v, j.JByte(4))
assert v.player.team == 0 and v.pendingColor == 0
a = player(s, 9, "Alpha")
assert a.player.team == 4
assert player(world("Other"), 1, "Alpha").player.team == 0
print("team tests passed")


def load(s):
    o = s.networking_other = C(b + "NetworkingOther")()
    o.kryo_lock = C("java.lang.Object")()
    o.kryo = C("com.esotericsoftware.kryo.Kryo")()
    s.LoadServerStuff()
    return s.game_instance.world.biome_current.quads_owned_array[2][1]


q = load(s)
q.SetOwnerOnline(a.player)
q.AddEditor("Beta")
s.SaveServerStuff()
s = world()
q = load(s)
assert (
    q.owner_info == 2
    and q.CheckIfCanEdit("Alpha")
    and q.CheckIfCanEdit("Beta")
    and not q.CheckIfCanEdit("Gamma")
)
assert not q.RemoveOwner(u.player)
assert q.RemoveOwner(a.player)
s.SaveServerStuff()
assert load(world()).owner_info == 0
print("claim tests passed")

j.JObject(T.worldPrefs(s.game_instance.world), C(d + "Preferences")).clear()
assert player(world(), 5, "Alpha").player.team == 0
print("world cleanup passed")

# Real JCA keys stand in for the Android-only non-exportable keystore handle.
Auth = C(n + "Auth")
Login = C(n + "Login")
Msg = C(b + "NetworkingOther$Message")
kg = C("java.security.KeyPairGenerator").getInstance("EC")
kg.initialize(C("java.security.spec.ECGenParameterSpec")("secp256r1"))
first = kg.generateKeyPair()
second = kg.generateKeyPair()


def session():
    c = C(n + "PlayerConnHinterLands")()
    c.conn = C(b + "ServerMultiplayerBase$PlayerConnection")()
    c.conn.id = 3
    assert not Auth.route(s, c, Msg(3, Login()))
    assert len(c.challenge) == 32
    return c


def signed(c, key=first):
    p = C(n + "RegisterClassesForKryo$PlayerInitial")()
    p.name = "Blue Fox"
    return Auth.sign(key, c.challenge, p)


c = session()
packet = signed(c)
identity = str(packet.profile.device_hashkey)
assert not Auth.route(s, c, Msg(3, "before login"))
assert not Auth.route(s, c, Msg(3, packet.profile))
msg = Msg(3, packet)
assert Auth.route(s, c, msg) and c.verified
assert msg.object.id == 3 and msg.object.device_hashkey == identity
assert Auth.route(s, c, Msg(3, "after login"))
assert not Auth.route(s, c, Msg(3, packet.profile))
assert not Auth.route(s, c, Msg(3, packet))
assert not Auth.route(s, session(), Msg(3, packet))
c = session()
packet = signed(c)
assert Auth.verify(c, packet) and packet.profile.device_hashkey == identity
c = session()
packet = signed(c, second)
packet.profile.device_hashkey = identity
assert Auth.verify(c, packet) and packet.profile.device_hashkey != identity
c = session()
packet = signed(c)
packet.publicKey = second.getPublic().getEncoded()
assert not Auth.verify(c, packet) and not c.verified
c = session()
packet = signed(c)
packet.profile.name = "Different Name"
assert not Auth.verify(c, packet) and c.challenge is None
c = session()
packet = signed(c)
c.issued -= 61000000000
assert not Auth.verify(c, packet)
print("login tests passed")
restored = backup(first, identity, session, signed, Auth)

# Exercise the envelope with the game's bundled Kryo before restoring a claim.
Kryo = C("com.esotericsoftware.kryo.Kryo")
Output = C("com.esotericsoftware.kryo.io.Output")
Input = C("com.esotericsoftware.kryo.io.Input")


def wire(packet):
    k = Kryo()
    k.register(Login.class_)
    out = Output(1024, -1)
    k.writeClassAndObject(out, packet)
    return k.readClassAndObject(Input(out.toBytes()))


def authenticated(key, name):
    c = session()
    p = C(n + "RegisterClassesForKryo$PlayerInitial")()
    p.name = name
    packet = wire(Auth.sign(key, c.challenge, p))
    msg = Msg(3, packet)
    assert Auth.route(s, c, msg)
    result = C(g + "entities.PlayerNew")()
    result.device_hashkey = msg.object.device_hashkey
    result.name = msg.object.name
    return result


s = world("Signed login")
q = load(s)
q.SetOwnerOnline(authenticated(first, "Owner"))
s.SaveServerStuff()
s = world("Signed login")
q = load(s)
assert not q.RemoveOwner(authenticated(second, "Owner"))
assert q.RemoveOwner(authenticated(first, "New display name"))
print("signed claim recovery passed")

codec = C(n + "CloudCodec")
reader = codec.json()
writer = codec.json()
hello = codec.decode(reader, "Login", json.dumps({"nonce": list(range(-16, 16))}))
profile = C(n + "RegisterClassesForKryo$PlayerInitial")()
profile.name = "Cloud Fox"
profile.head_equipped = -32768 + 161
profile.colors_customization = j.JArray(j.JInt)([123] * 7)
kind, body = str(codec.encode(writer, Auth.sign(first, hello.nonce, profile))).split(
    "\n", 1
)
assert kind == "Login"
packet = json.loads(body)
assert (
    len(packet["publicKey"]) == 91
    and packet["profile"]["name"] == "Cloud Fox"
    and len(packet["profile"]["colors_customization"]) == 7
)
assert "class" not in packet
assert set(packet["profile"]) == {
    "name",
    "colors_customization",
    "hair_sel",
    "chest_sel",
    "kills",
    "deaths",
    "mins_played",
}
assert set(packet) == {"profile", "publicKey", "proof"}
assert (
    profile.head_equipped == -32768 + 161
)  # Serialization leaves the offline profile alone.
chunk = codec.decode(
    reader,
    "QuadWithRects",
    json.dumps(
        dict(
            is_fg=True,
            quad_min_x=8,
            quad_min_y=7,
            last_for_quad=True,
            rectangles=[
                dict(x=11264, y=11232, width=32, height=32, material_type=-126)
            ],
        )
    ),
)
assert chunk.rectangles[0].material_type == -126
claim = codec.decode(
    reader,
    "OwnedQuadNetwork",
    json.dumps(
        dict(
            x_pos=8,
            y_pos=7,
            owner_info=2,
            owner_name="Owner",
            owner_device_hashkey="verified",
            editors_device_hashkey=["editor"],
            minutes_till_free=0,
        )
    ),
)
assert claim.editors_device_hashkey.get(0) == "editor"
assert codec.decode(reader, "Unknown", "{}") is None
print("cloud wire codec passed")
kind, body = str(codec.encode(writer, Auth.sign(restored, hello.nonce, profile))).split(
    "\n", 1
)
assert len(json.loads(body)["publicKey"]) > 182 and profile.device_hashkey == identity
result = subprocess.run(
    ["node", "mod/tests/cloud-roundtrip.js"],
    input=kind + "\n" + body,
    text=True,
    stdout=subprocess.PIPE,
    check=True,
)
packets = {}
fruit = []
for msg in json.loads(result.stdout):
    kind, body = msg.split("\n", 1)
    if kind == "Ready":
        continue
    parsed = codec.decode(reader, kind, body)
    assert parsed is not None, kind
    if kind == "CollectableSpawn" and parsed.item_type == -32768 + 113:
        drop = C(g + "entities.Collectable")()
        drop.vel = C("com.badlogic.gdx.math.Vector2")()
        drop.SetVelocityInit(parsed.vel_init)
        assert drop.vel.y == abs(drop.vel.x) / 2 and parsed.count == 1
        fruit.append((parsed.x, drop.vel.x))
    packets[kind] = parsed
assert packets["Finished"].type == -128
assert packets["OwnedQuadNetwork"].owner_device_hashkey == profile.device_hashkey
assert packets["QuadTreeDef"].width == 22528
print("JVM to Worker login and world load passed")
assert len(packets["ChestSendItems"].item_nums) == 40
assert packets["ItemPlaceInWorld"].type == -32708
assert len(fruit) == 2
assert all(x == 281 * 32 and abs(v) in (4, 8, 12, 20) for x, v in fruit)
print("Worker fruit drops -> APK independent launch velocities passed")
assert packets["TreeNetwork"].height_tiles >= 2
assert packets["EnemySpawned"].size in (1, 2, 3)
assert packets["TroutSpawned"].size == 2
assert catalog() == Path("worker/catalog.js").read_text()
bag = packets["Bag"]
assert len(bag.nums) == 100 and -32706 not in bag.nums
miner = C(g + "entities.PlayerNew")()
miner.eam = C(g + "externalfiles.ExternalAssetManager")()
miner.eam.items_hash = C("java.util.HashMap")()
for index in range(214):
    obj = C(g + "externalfiles.Items$Item_2015_30_04")()
    obj.id = -32768 + index
    miner.eam.items_hash.put(j.JShort(obj.id), obj)
miner.items = C(g + "tools.InventoryItems")()
miner.bagServer = C(n + "Cloud")()
miner.money = 100000
miner.applyBag(bag)
assert (
    miner.money == 0
    and miner.items.item_count[3] == 4
    and miner.item_held.id == -32768 + 24
)
assert miner.chest_equipped.id == -32768 + 140 and miner.head_equipped.id == -32768
# Exercise the patched player methods with all 214 original item records.
probe = C(g + "entities.PlayerNew")()
probe.bagLast = C(n + "Bag")()
master = [f"sword_tolen{i}" for i in range(1, 14)] + ["sword_tara1", "sword_tara2"]
shop = C(g + "ui.StoreUI")
ordinary = []
for weapon in items_table():
    name = str(weapon.name)
    if name == "bullet_pistol":
        assert shop.packSize(weapon.id) == 15 and shop.packPrice(weapon) == 30
        assert shop.resale(weapon, 0.3) == 1
    else:
        assert shop.packSize(weapon.id) == 1 and shop.packPrice(weapon) == weapon.cost
        assert int(shop.resale(weapon, 0.3)) == int(weapon.cost * 0.3)
    scaled = name.startswith("sword_") and name not in master
    if scaled:
        ordinary.append(name)
    expected = weapon.damage / 2 if scaled else weapon.damage
    probe.mainhand_equipped = probe.item_held = weapon
    probe.GetTotalDamage()
    assert probe.damage_total_current == expected, name
    for i, sold in enumerate(master):
        probe.bagLast.soldSwords = 1 << i
        assert probe.swordSold(weapon) == (sold == name), name
assert len(ordinary) == 7
print("APK sword damage and sold-out masks verified against items.bin")
miner.bagChanges()
assert miner.bagServer.sent is None
miner.mainhand_equipped = miner.item_held
miner.bagChanges()
k, body = str(codec.encode(writer, miner.bagServer.sent)).split("\n")
assert k == "BagAction" and json.loads(body) == dict(op="equip", a=10, b=-32768 + 24)
print("JVM authoritative bag restore, equipment delta and item catalog passed")
assert packets["LiveStockSpawned"].size == 2
assert packets["LiveStockUpdateTCP"].health == 100
assert packets["LiveStockSpawned"].type in (-128, -127, -126)
assert packets["NPCInitial"].id == -126
assert packets["NPCUpdateTCP"].id_npc == -126 and packets["NPCUpdateTCP"].vel_x > 0
assert packets["NPCUpdateUDP"].x > packets["NPCInitial"].x
assert packets["BugSpawned"].type in (-128, -127)
for kind in ["TreeRemove", "ItemPlaceInWorld", "CollectableSpawn"]:
    assert str(codec.encode(writer, packets[kind])).startswith(kind + "\n")
print("cloud entities and chest packets passed")
for name, fields in {
    "MobDamage": dict(id=2, damage=20, type=0, dir=1, x=11264, y=11264),
    "ChestAddItem": dict(chest_id=1, chest_pos=0, item_num=-32767, item_count=5),
    "TreeAdd": dict(type=0, x_tile=357, y_tile=352),
    "DoorInteract": dict(id=5, dir=True, open=False),
    "PlayerTeamChange": dict(id=1, new_team=3),
}.items():
    packet = C(n + "RegisterClassesForKryo$" + name)()
    for key, value in fields.items():
        if (name == "MobDamage" and key in ("type", "dir")) or key == "new_team":
            value = j.JByte(value)
        setattr(packet, key, value)
    tag, data = str(codec.encode(writer, packet)).split("\n", 1)
    assert tag == name and json.loads(data) == fields, (name, data)
print("outbound action fields passed")

# Two copies of the original combat routines, with independent local players.
from combat import exercise

exercise(first, second, codec, miner.eam)

browser = C(g + "ui.newmenus.server_list.ServerList")()
browser.servers_info2 = C("java.util.ArrayList")()
browser.addCloud()
row = browser.servers_info2.get(0)
assert (row.name, row.ip, row.port, row.pinged) == (
    "HinterLands Cloud",
    "cloud",
    443,
    True,
)
browser.status.online, browser.status.capacity, browser.status.ping = 4, 12, 33
browser.status.locked = browser.status.done = True
browser.pollCloud()
assert (row.num_players, row.max_players, row.ping, row.pwd) == (4, 12, 33, True)
assert browser.server_updated and browser.status is None
for kind in ("LiveStock", "Trout"):
    cls = C(g + "entities.mobs." + kind)
    cls.HEALTHS = j.JArray(j.JShort)([20, 100, 200])
    mob = cls()
    if kind == "LiveStock":
        mob.size = 2
        dimensions = (70.4, 70.4, 100)
    else:
        mob.size_x, mob.size_y = 3, 1
        dimensions = (105.6, 35.2, 200)
    mob.SetDefaults()
    assert (round(mob.width, 1), round(mob.height, 1), mob.health) == dimensions
    mob.x, mob.y = 20, 30
    assert mob.renderx() == 20 and mob.rendery() == 30
    packet = C(n + "RegisterClassesForKryo$" + kind + "UpdateUDP")()
    packet.x, packet.y = 26, 34
    mob.cloudMove(packet)
    assert mob.x == 20 and mob.y == 30
    assert 20 <= mob.renderx() <= 26 and 30 <= mob.rendery() <= 34
motion = C(g + "CloudMotion")()
motion.update(22526, 0, 2, 8, 1)
assert motion.sample(True, 25000001) == 0 and motion.sample(False, 25000001) == 4
motion.update(2, 8, 10, 12, 25000001)
assert motion.sample(True, 50000001) == 5 and motion.sample(False, 75000001) == 12
motion.update(10, 12, 500, 5, 75000001)
assert motion.sample(True, 75000001) == 500
print("Cloud browser, original animal hitboxes and seam-safe interpolation passed")
