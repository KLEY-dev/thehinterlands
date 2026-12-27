"""Exercise the game's combat bytecode over actual cloud frames without Android."""

import json
import subprocess
import zipfile
import jpype as j


def exercise(first, second, codec, assets):
    g = "com.ackmi.the_hinterlands."
    n = g + "networking2."
    C = j.JClass
    game = C("com.ackmi.basics.common.Game")
    game.GAME_PLAY_TYPE = j.JByte(1)
    game.GAME_PLAY_CREATIVE = j.JByte(2)
    Auth = C(n + "Auth")
    clients = {}
    reader, writer = codec.json(), codec.json()
    with subprocess.Popen(
        ["node", "mod/tests/combat-roundtrip.js"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as host:

        def exchange(sender, *packets):
            frames = [str(codec.encode(writer, m)) for m in packets]
            print(json.dumps([sender, frames]), file=host.stdin, flush=True)
            replies = []
            for recipient, frame in json.loads(host.stdout.readline()):
                tag, data = frame.split("\n", 1)
                msg = codec.decode(reader, tag, data)
                assert msg is not None
                replies.append((recipient, tag, msg))
            return replies

        for i, key in [(1, first), (2, second)]:
            h = C(n + "ClientNetworkHelper")()
            clients[i] = h
            h.client = C("com.ackmi.basics.networking.ClientMultiplayerBase")()
            h.client.sent = C("java.util.ArrayList")()
            h.game_instance = C(g + "ingame.GameInstance")()
            h.game_instance.players = C("java.util.ArrayList")()
            for k in [1, 2]:
                p = C(g + "entities.PlayerNew")()
                p.name = "Miner" + str(k)
                p.id_byte = k
                p.health_max = p.health = 100
                p.breath_max = p.hunger_max = p.breath = p.hunger = j.JByte(100)
                p.vel = C("com.badlogic.gdx.math.Vector2")()
                p.client = h
                for field in (
                    "shield_active",
                    "invincible",
                    "invincible_respawned",
                    "in_water",
                    "in_water_top",
                    "in_lava",
                    "potion_active_stone_decr_dam",
                    "potion_active_mud_decr_dam",
                ):
                    setattr(p, field, j.JBoolean(False))
                h.game_instance.players.add(p)
                if k == i:
                    h.my_char = p
            h.game_screen = C(g + "ingame.GameScreen")()
            h.game_screen.my_char = h.my_char
            profile = C(n + "RegisterClassesForKryo$PlayerInitial")()
            profile.name = h.my_char.name
            profile.colors_customization = j.JArray(j.JInt)([123] * 7)
            login = Auth.sign(key, j.JArray(j.JByte)([i] * 32), profile)
            [(recipient, kind, team)] = exchange(i, login)
            assert (recipient, kind) == (i, "PlayerTeamChange")
            h.IN_PlayerTeamChanged(team)

        a, b = clients.values()
        victim = b.my_char

        def flush(h):
            sent = h.client.sent
            replies = exchange(h.my_char.id_byte, *list(sent))
            sent.clear()
            return replies

        def strike(damage):
            a.OUT_PlayerPVPDamage(2, damage, 1, 1)
            [(to, kind, m)] = flush(a)
            assert (to, kind, m.id, m.id_damager) == (2, "PlayerPVPDamage", 2, 1)
            b.IN_PvPDamage(m)

        a.OUT_TextPM("hello", j.JArray(j.JByte)([2]))
        [(to, kind, m)] = flush(a)
        assert (to, kind, m.id, str(m.text), list(m.ids_recepients)) == (
            2,
            "NetTextPM",
            1,
            "hello",
            [2],
        )
        a.OUT_ProjectileSpawn(-32768 + 118, 0, 9012, 18924, -20, 1.0, 1)
        [(to, kind, m)] = flush(a)
        assert (to, kind, m.owner_id, m.type, m.GetPower()) == (
            2,
            "ProjectileSpawn",
            1,
            -32768 + 118,
            1.0,
        )
        a.OUT_ProjectileRemove(-20, 1)
        [(to, kind, m)] = flush(a)
        assert (to, kind, m.id, m.owner_id) == (2, "ProjectileRemove", -20, 1)
        a.OUT_PlayerPushed(2, -6)
        [(to, kind, m)] = flush(a)
        assert (to, kind) == (2, "PlayerPushed")
        b.IN_PlayerPushed(m)
        assert victim.vel.x == -6
        # Inventory, crafting, NPCs and other panels use UI_OPEN_OTHER (1).
        # Chat has its own value (2). Offline/LAN keep the vanilla menu guard.
        victim.UI_open_type = j.JByte(1)
        strike(25)
        victim.Damage(20, j.JByte(-128))
        assert victim.health == 100 and not b.client.sent
        victim.bagServer = C(n + "Cloud")()
        victim.shield_active = j.JBoolean(True)
        # ObjectPhysical20 starts with 50 shield HP. A Swordmaster sword has
        # 67 base damage; the first strong PvP swing sends 3x that amount.
        heavy = 67 * 3
        # A previously damaged shield below one quarter passes through
        # only the truncated deficit (12.5 - 5), not the sword's full damage.
        victim.shield_health_total = 50
        victim.shield_health = 5
        victim.shield_blocking_size = 0.1
        strike(heavy)
        assert not victim.shield_active and victim.health == 93
        [(to, kind, m)] = flush(b)
        assert (to, kind, m.health) == (1, "PlayerStats", 93)

        victim.health = 100
        victim.shield_active = j.JBoolean(True)
        victim.shield_health = 50
        victim.shield_blocking_size = 1
        for remaining in (37.5, 25, 12.5):
            victim.invincible = j.JBoolean(False)  # next eligible hit
            strike(heavy)
            assert victim.shield_active and victim.shield_health == remaining
            assert victim.shield_blocking_size == remaining / 50
            strike(heavy)  # still invincible from the previous hit
            assert victim.shield_health == remaining and victim.health == 100
        victim.invincible = j.JBoolean(False)
        strike(heavy)
        assert not victim.shield_active and victim.shield_health == 0
        assert victim.shield_blocking_size == 0 and victim.health == 99
        [(to, kind, m)] = flush(b)
        assert (to, kind, m.health) == (1, "PlayerStats", 99)
        victim.invincible = j.JBoolean(False)
        remote = b.game_instance.FindPlayerByID(1)
        remote.blocked = True
        strike(25)
        assert victim.health == 99
        remote.blocked = False
        victim.UI_open_type = j.JByte(2)
        victim.armor_total = 5
        strike(25)
        assert victim.health == 79 and victim.knocked_back
        [(to, kind, m)] = flush(b)
        assert (to, kind, m.id, m.health) == (1, "PlayerStats", 2, 79)
        m.UpdatePlayer(a.game_instance.FindPlayerByID(2))
        assert a.game_instance.FindPlayerByID(2).health == 79
        victim.invincible = j.JBoolean(False)
        strike(heavy)
        assert (
            victim.health == 0
            and victim.state == 3
            and victim.deaths == 1
            and remote.kills == 1
        )
        [
            (to, kind, stats),
            (to2, kind2, death),
            (to3, kind3, spawn),
            (to4, kind4, bag),
        ] = flush(b)
        assert (to3, kind3, to4, kind4) == (2, "PlayerPosInitial", 2, "Bag")
        victim.eam = assets
        victim.items = C(g + "tools.InventoryItems")()
        victim.applyBag(bag)
        assert list(victim.items.item_nums)[:4] == [-32744, -32743, -32742, -32768]
        assert victim.item_held.id == -32744 and victim.chest_equipped.id == -32768
        victim.SetSpawn(spawn.x, spawn.y)
        assert (to, kind, stats.health) == (1, "PlayerStats", 0)
        assert (to2, kind2, death.id_damager) == (1, "PlayerDied", 1)
        a.IN_PlayerDied(death)
        assert a.my_char.kills == 1 and a.game_instance.FindPlayerByID(2).deaths == 1
        victim.SetAlive()
        assert (victim.x, victim.y) == (spawn.x, spawn.y) and spawn.x > 0
        [(to, kind, m)] = flush(b)
        assert (to, kind, m.health) == (1, "PlayerStats", 100)
        strike(50)
        assert victim.health == 100 and victim.invincible_respawned
        # /kill must work even during the post-respawn protection window.
        victim.shield_active = j.JBoolean(True)
        victim.Damage(-1, j.JByte(-122))
        victim.Damage(-1, j.JByte(-122))
        assert victim.health == 0 and victim.state == 3 and victim.deaths == 2
        replies = flush(b)
        deaths = [m for to, kind, m in replies if kind == "PlayerDied"]
        assert len(deaths) == 1 and deaths[0].cause_of_death == -122
        assert deaths[0].id_damager == 0 and remote.kills == 1
        victim.SetAlive()
        flush(b)
        victim.shield_active = j.JBoolean(False)
        print(
            "JVM PvP: Cloud menu damage, LAN menu protection, private message, projectile, respawn, pushes, shield, invincibility, block, armor, damage, HP, death and scores passed"
        )
        [(to, kind, packet), (_, position, loc)] = exchange(0)
        assert position == "EnemyUpdateUDP" and loc.x == 9000 and loc.y == 578 * 32
        assert (to, kind, packet.state) == (2, "EnemyUpdateTCP", 8)
        mob = C(g + "entities.mobs.EnemyTar")()
        packet.UpdateEntity(mob)
        mob.x = mob.y = victim.x = victim.y = 0
        victim.width, victim.height = 48, 86.4
        mob.width, mob.height = 70.4, 56.32
        mob.attack_dist_x = mob.width * 0.1
        mob.rect_attack = C("com.ackmi.basics.ui.Rectangle2")()
        mob.rect_attack.height = mob.height * 1.5
        mob.initDamage()
        assert mob.damage == 20
        # Compare an actual Android hit packet and the first Worker physics step
        # with the original Enemy.Damage method, before resetting for the attack.
        hit = C(n + "RegisterClassesForKryo$MobDamage")()
        hit.type, hit.id, hit.damage, hit.dir = j.JByte(0), 42, 12, j.JByte(-1)
        mob.vel = C("com.badlogic.gdx.math.Vector2")()
        mob.collision_B = j.JBoolean(True)
        mob.Damage(hit.damage, hit.dir, 9000, 578 * 32)
        [(_, status, hurt), (_, motion, moved)] = exchange(2, hit)
        assert (status, motion) == ("EnemyUpdateTCP", "EnemyUpdateUDP")
        assert hurt.health == mob.health == 188 and hurt.state == mob.state == 13
        assert moved.x == 9000 + mob.vel.x * 0.5
        assert abs(moved.y - (578 * 32 + mob.vel.y - 0.55)) < 0.002
        mob.stunned_delay = 0.5
        assert mob.Stunned(0.5) and not mob.Stunned(0.02)
        mob.collision_B = j.JBoolean(False)
        mob.Damage(1, j.JByte(1), 0, 0)
        assert mob.vel.x == 28 and mob.vel.y == 7
        print("APK Enemy.Damage -> Worker hit state and knockback step passed")
        [(_, _, packet), (_, position, _)] = exchange(0)
        assert position == "EnemyUpdateUDP"
        packet.UpdateEntity(mob)
        mob.ANIM_ATTACKING = 1
        mob.selectAttack(0, 0, victim)
        assert mob.curr_anim == mob.ANIM_ATTACKING
        with zipfile.ZipFile("mod/input/original.bin") as apk:
            animation = json.loads(apk.read("assets/assets/animations/tar.json"))[
                "animations"
            ]["attack"]
        listener = C(g + "entities.mobs.EnemyTar$1")()
        setattr(listener, "this$0", mob)
        event = C("com.esotericsoftware.spine.Event")()
        event.data = C("com.esotericsoftware.spine.EventData")()
        event.data.name = animation["events"][0]["name"]
        victim.UI_open_type = j.JByte(1)
        victim.invincible_respawned = j.JBoolean(False)
        victim.armor_total = 0
        mob.hit_a_player = j.JBoolean(False)
        victim.contact(mob)
        assert victim.health == 100
        # An event that misses the player must not turn into a delayed hit.
        victim.x = 500
        listener.event(0, event)
        victim.contact(mob)
        victim.x = 0
        victim.contact(mob)
        assert victim.health == 100
        for hp in (80, 60, 40, 20, 0):
            # Advance past the previous hit's invulnerability between swings.
            victim.invincible = j.JBoolean(False)
            listener.event(0, event)
            victim.contact(mob)
            assert victim.health == hp and not mob.hit_a_player
            replies = flush(b)
            assert replies[0][1] == "PlayerStats" and replies[0][2].health == hp
        assert victim.state == 3 and victim.deaths == 3
        assert replies[-1][1] == "PlayerDied" and replies[-1][2].cause_of_death == -128
        assert replies[-1][2].id_damager == 0
        print(
            "Worker tar attack -> APK animation selection, event, hitbox, HP and death passed"
        )
        host.stdin.close()
        assert host.wait(timeout=5) == 0
