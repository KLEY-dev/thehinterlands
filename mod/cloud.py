"""Only redirect explicit cloud joins. Normal TCP/UDP and local hosts remain intact."""

from pathlib import Path

COMMON = "Login PlayerUpdateUDP PlayerUpdateTCP PlayerTeamChange NetText2 TileSetTypeFG TileSetTypeBG TileFGToBG TileBGToFG"
SHARED = "TreeRemove ItemPlaceInWorld WorldItemRemove DoorInteract SignText ChestAddItem ChestRemoveItem ChestRemoveItemCount ChestRemoveAll ChestMoveItem CollectableSpawn ItemHeldChanged PlayerStats PlayerDied PlayerBuff PlayerPushed PlayerPVPDamage NetTextPM ProjectileRemove ProjectileSpawn BugRemove"
FROM_HOST = "TreeNetwork TreeUpdate ChestSendItems CollectableCollected CollectableRemoved EnemySpawned EnemyUpdateUDP EnemyUpdateTCP EnemyRemoved LiveStockSpawned LiveStockUpdateUDP LiveStockUpdateTCP LiveStockRemoved NPCInitial NPCUpdateUDP BugSpawned TroutSpawned TroutUpdateUDP TroutUpdateTCP TroutRemoved"
TO_HOST = (
    "TreeAdd TreeHarvest MobDamage ChestRequestItems ChestDoneUsing TimeSet SpawnSet"
)
COMMON += " " + SHARED
INBOUND = (
    COMMON
    + " "
    + FROM_HOST
    + " PlayerPosInitial PlayerInitial PlayerDisconnect QuadTreeDef QuadWithRects ServerTime Finished QuadOwnedDefNetwork OwnedQuadNetwork InventoryAdd InventoryRemove"
).split()
OUTBOUND = (
    COMMON + " " + TO_HOST + " QuadOwnClaim QuadOwnRelease QuadOwnChangeAccess"
).split()


INBOUND.append("Bag")
OUTBOUND.remove("ItemHeldChanged")  # bagChanges sends the actual changed slots
OUTBOUND.append("BagAction")


def descriptor(kind):
    if kind in ("Bag", "BagAction"):
        return "Lcom/ackmi/the_hinterlands/networking2/" + kind + ";"
    if kind == "Login":
        return "@Login"
    if kind == "OwnedQuadNetwork":
        return "Lcom/ackmi/the_hinterlands/world/prebox2d/OwnedQuad$OwnedQuadNetwork;"
    return "Lcom/ackmi/the_hinterlands/networking2/RegisterClassesForKryo$" + kind + ";"


def codec():
    # Never let the wire name a Java type. Use only explicit 0.449 packet classes.
    code = """.class public final @Codec
.super Ljava/lang/Object;
.method public static json()@Json
    .locals 2
    new-instance v0, @Json
    sget-object v1, Lcom/badlogic/gdx/utils/JsonWriter$OutputType;->json:Lcom/badlogic/gdx/utils/JsonWriter$OutputType;
    invoke-direct {v0, v1}, @Json-><init>(Lcom/badlogic/gdx/utils/JsonWriter$OutputType;)V
    const/4 v1, 0x0
    invoke-virtual {v0, v1}, @Json->setTypeName(@Str)V
    invoke-virtual {v0, v1}, @Json->setUsePrototypes(Z)V
    return-object v0
.end method
.method public static encode(@JsonLjava/lang/Object;)@Str
    .locals 2
"""
    # Only the cloud serializer sees this login. Never disclose offline gear.
    code += """    instance-of v0, p1, @Login
    if-eqz v0, :clean
    move-object v0, p1
    check-cast v0, @Login
    iget-object v0, v0, @Login->profile:@Initial
    if-eqz v0, :clean
    const/16 v1, -0x8000
"""
    for (
        name
    ) in (
        "head chest legs feet back hands neck shoulders waist mainhand offhand".split()
    ):
        code += f"    iput-short v1, v0, @Initial->{name}_equipped:S\n"
    code += """    const/16 v1, -121
    iput-byte v1, v0, @Initial->wings_equipped:B
    :clean
"""
    for kind in OUTBOUND:
        code += f"""    instance-of v0, p1, {descriptor(kind)}
    if-eqz v0, :after_{kind}
    const-string v0, "{kind}\\n"
    goto/16 :write
  :after_{kind}
"""
    code += """    const/4 v0, 0x0
    return-object v0
  :write
    invoke-virtual {p0, p1}, @Json->toJson(Ljava/lang/Object;)@Str
    move-result-object v1
    invoke-virtual {v0, v1}, @Str->concat(@Str)@Str
    move-result-object v0
    return-object v0
.end method
.method public static decode(@Json@Str@Str)Ljava/lang/Object;
    .locals 1
"""
    for kind in INBOUND:
        code += f"""    const-string v0, "{kind}"
    invoke-virtual {{v0, p1}}, @Str->equals(Ljava/lang/Object;)Z
    move-result v0
    if-eqz v0, :after_{kind}
    const-class v0, {descriptor(kind)}
    goto/16 :read
  :after_{kind}
"""
    return code + """    const/4 v0, 0x0
    return-object v0
  :read
    invoke-virtual {p0, v0, p2}, @Json->fromJson(Ljava/lang/Class;@Str)Ljava/lang/Object;
    move-result-object v0
    return-object v0
.end method
"""


def install(root, aliases, expand, replace):
    aliases.update(
        Cloud="Lcom/ackmi/the_hinterlands/networking2/Cloud;",
        Codec="Lcom/ackmi/the_hinterlands/networking2/CloudCodec;",
        Json="Lcom/badlogic/gdx/utils/Json;",
        Socket="Lokhttp3/WebSocket;",
        KClient="Lcom/ackmi/basics/networking/kryonet/ClientMultiplayerKryo;",
    )
    (root / "networking2/Cloud.smali").write_text(
        expand(Path(__file__).with_name("Cloud.smali.in").read_text())
    )
    (root / "networking2/CloudCodec.smali").write_text(expand(codec()))
    base = root / "../basics/networking/ClientMultiplayerBase.smali"
    text = replace(
        base.read_text(),
        ".field public state:I",
        ".field public volatile state:I\n.field public volatile cloud:@Cloud",
    )
    for name in ["OUT_SendReliable", "OUT_SendUnReliable"]:
        anchor = f".method public {name}(Ljava/lang/Object;B)V\n    .locals 2"
        text = replace(
            text,
            anchor,
            anchor + """
    iget-object v0, p0, @Client->cloud:@Cloud
    if-eqz v0, :local
    invoke-virtual {v0, p1}, @Cloud->send(Ljava/lang/Object;)V
    return-void
    :local""",
        )
    base.write_text(text)
    client = root / "../basics/networking/kryonet/ClientMultiplayerKryo.smali"
    anchor = "invoke-super {p0}, @Client->Connect()V"
    text = replace(
        client.read_text(),
        anchor,
        anchor + """
    iget-object v0, p0, @KClient->ip_server:@Str
    const-string v1, "thehinterlands.enclave-empire.workers.dev"
    invoke-virtual {v1, v0}, @Str->equalsIgnoreCase(@Str)Z
    move-result v1
    if-nez v1, :use_cloud
    const-string v1, "cloud"
    invoke-virtual {v1, v0}, @Str->equalsIgnoreCase(@Str)Z
    move-result v1
    if-nez v1, :use_cloud
    const-string v1, "cloud-old"
    invoke-virtual {v1, v0}, @Str->equalsIgnoreCase(@Str)Z
    move-result v1
    if-eqz v1, :local
    :use_cloud
    move-object v2, v0
    new-instance v0, @Cloud
    invoke-direct {v0, p0}, @Cloud-><init>(@Client)V
    iput-object v0, p0, @Client->cloud:@Cloud
    iget-object v1, p0, @Client->password:@Str
    invoke-virtual {v0, v1, v2}, @Cloud->open(@Str@Str)V
    return-void
    :local""",
    )
    for name in ["Disconnect", "Dispose"]:
        anchor = f".method public {name}()V\n    .locals 1"
        text = replace(
            text,
            anchor,
            anchor + """
    iget-object v0, p0, @Client->cloud:@Cloud
    if-eqz v0, :local
    invoke-virtual {v0}, @Cloud->stop()V
    :local""",
        )
    client.write_text(text)
    menu = root / "ui/newmenus/MenuMultiPlayer.smali"
    text = menu.read_text()
    offset = text.index("const/16 v15, 0x20", text.index("->input_ip_address:"))
    text = text[:offset] + text[offset:].replace(
        "const/16 v15, 0x20", "const/16 v15, 0x50", 1
    )
    # Don't log the world password in the original direct-connect debug string.
    anchor = (
        "sget-object p4, Lcom/ackmi/basics/common/Game;->SERVER_PWD:Ljava/lang/String;"
    )
    text = text.replace(anchor, 'const-string p4, "[hidden]"', 1)
    menu.write_text(text)
    # A cloud session sends each leaf once and then streams only deltas. Keep the
    # client's loaded leaves on backtracking (the original LAN host re-sends them).
    screen = root / "ingame/GameScreen.smali"
    anchor = "check-cast v1, Lcom/ackmi/the_hinterlands/world/prebox2d/Quad;"
    offset = screen.read_text().index(".method RemoveQuadsNotNeeded()V")
    text = screen.read_text()
    end = text.index(".end method", offset)
    text = (
        text[:offset]
        + replace(
            text[offset:end],
            anchor,
            anchor + """
    iget-object v2, p0, @Screen->client:@Client
    iget-object v2, v2, @Client->cloud:@Cloud
    if-nez v2, :goto_0""",
        )
        + text[end:]
    )
    # CreateQuadsOwned divides these dimensions by the advertised grid counts.
    biome = "Lcom/ackmi/the_hinterlands/world/prebox2d/Biome2016;"
    anchor = "invoke-virtual {v4, v5, v6, v1, v3}, " + biome + "->SetQuadTree(FFFZ)V"
    text = replace(
        text,
        anchor,
        f"""iput v5, v4, {biome}->width_px:F
    iput v6, v4, {biome}->height_px:F
    """ + anchor,
    )
    # An existing character may already have a different offline spawn. Always
    # position it at the cloud save before entering the streamed map.
    anchor = "check-cast v1, Lcom/ackmi/the_hinterlands/networking2/RegisterClassesForKryo$PlayerPosInitial;"
    text = replace(
        text,
        anchor,
        anchor + """
    iget-object v4, v0, @Screen->client:@Client
    iget-object v4, v4, @Client->cloud:@Cloud
    if-eqz v4, :original_spawn
    # Subsequent PlayerPosInitial messages set a bed, not a teleport.
    iget v4, v0, @Screen->state:I
    const/4 v5, 0x2
    if-eq v4, v5, :original_spawn
    iget-object v4, v0, @Screen->my_char:@Player
    const/4 v5, 0x0
    iput v5, v4, @Player->spawn_x:F
    iput v5, v4, @Player->spawn_y:F
    :original_spawn""",
    )
    screen.write_text(text)
