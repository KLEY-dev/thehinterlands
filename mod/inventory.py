"""Cloud-only inventory bridge. Keep server packets off the LAN Kryo registry."""

# PlayerNew's ARMOR constants, followed by the active hotbar item.
SLOTS = "head neck chest shoulders hands waist legs feet ring1 ring2 mainhand offhand - - ranged pick axe hammer head_vanity chest_vanity shoulders_vanity hands_vanity waist_vanity legs_vanity feet_vanity ammo back item_held".split()


def packet(name, fields):
    return (
        f".class public final @{name}\n.super Ljava/lang/Object;\n"
        + "".join(".field public " + field + "\n" for field in fields.split())
        + """
.method public constructor <init>()V
    .locals 0
    invoke-direct {p0}, Ljava/lang/Object;-><init>()V
    return-void
.end method
"""
    )


def player_methods():
    # Keep the cloud marker on the gameplay clone, not a process-global flag.
    code = """
.method public bagRequest(@StrII)V
    .locals 2
    iget-object v0, p0, @Player->bagServer:@Cloud
    if-eqz v0, :done
    new-instance v1, @Request
    invoke-direct {v1}, @Request-><init>()V
    iput-object p1, v1, @Request->op:@Str
    iput p2, v1, @Request->a:I
    iput p3, v1, @Request->b:I
    invoke-virtual {v0, v1}, @Cloud->send(Ljava/lang/Object;)V
    :done
    return-void
.end method
.method public bagSlot(@BagI@Asset)V
    .locals 3
    const/16 v0, -0x8000
    if-eqz p3, :empty
    iget-short v0, p3, @Asset->id:S
    :empty
    iget-object v1, p1, @Bag->gear:[S
    aget-short v2, v1, p2
    if-eq v2, v0, :done
    aput-short v0, v1, p2
    const-string v1, "equip"
    invoke-virtual {p0, v1, p2, v0}, @Player->bagRequest(@StrII)V
    :done
    return-void
.end method
.method public bagChanges()V
    .locals 4
    iget-object v0, p0, @Player->bagLast:@Bag
    if-nez v0, :active
    return-void
    :active
    iget v1, p0, @Player->quick_sel_active:I
    iget v2, v0, @Bag->quick:I
    if-eq v1, v2, :gear
    iput v1, v0, @Bag->quick:I
    const-string v2, "quick"
    const/4 v3, 0x0
    invoke-virtual {p0, v2, v1, v3}, @Player->bagRequest(@StrII)V
    :gear
"""
    apply = """
.method public applyBag(@Bag)V
    .locals 5
    iput-object p1, p0, @Player->bagLast:@Bag
    iget-object v0, p0, @Player->items:@Items
    iget-object v1, p1, @Bag->nums:[S
    iget-object v2, p1, @Bag->counts:[S
    invoke-virtual {v0, v1, v2}, @Items->SetBoth([S[S)V
    iget v0, p1, @Bag->money:I
    iput v0, p0, @Player->money:I
    iget v0, p1, @Bag->quick:I
    iput v0, p0, @Player->quick_sel_active:I
    iget-object v0, p0, @Player->eam:@Assets
    iget-object v1, p1, @Bag->gear:[S
"""
    for i, name in enumerate(SLOTS):
        if name == "-":
            continue
        field = name if "_" in name else name + "_equipped"
        code += f"""    const/16 v1, {i}
    iget-object v2, p0, @Player->{field}:@Asset
    invoke-virtual {{p0, v0, v1, v2}}, @Player->bagSlot(@BagI@Asset)V
"""
        apply += f"""    const/16 v2, {i}
    aget-short v2, v1, v2
    invoke-static {{v2}}, Ljava/lang/Short;->valueOf(S)Ljava/lang/Short;
    move-result-object v3
    invoke-virtual {{v0, v3}}, @Assets->GetItem(Ljava/lang/Short;)@Asset
    move-result-object v4
"""
        if name != "item_held":
            apply += f"    iput-object v4, p0, @Player->{field}:@Asset\n"
    return (
        code
        + """    return-void
.end method
"""
        + apply
        + """    invoke-virtual {p0, v4}, @Player->SetItemHeld(@Asset)V
    invoke-virtual {p0}, @Player->GetTotalArmor()V
    return-void
.end method
"""
    )


def install(root, aliases, expand, replace):
    prefix = "Lcom/ackmi/the_hinterlands/"
    for key, name in dict(
        Bag="networking2/Bag",
        Request="networking2/BagAction",
        Items="tools/InventoryItems",
        Assets="externalfiles/ExternalAssetManager",
        Asset="externalfiles/Items$Item_2015_30_04",
        Hud="ingame/GameUI",
        Elder="ui/inventory/InventoryElderScrolls",
        Container="ui/inventory/InventoryContainer",
        Craft="ui/inventory/CraftingWindowElderScrolls",
        Store="ui/StoreUI",
        Helper="networking2/ClientNetworkHelper",
        Delete="ui/inventory/InventoryElderScrolls$2",
        Dialogue="ui/NPCDialogueUI",
    ).items():
        aliases[key] = prefix + name + ";"

    def file(key):
        return root / (aliases[key][len(prefix) : -1] + ".smali")

    def patch(key, anchor, body):
        path = file(key)
        path.write_text(replace(path.read_text(), anchor, body))

    file("Bag").write_text(
        expand(packet("Bag", "nums:[S counts:[S gear:[S quick:I money:I soldSwords:I"))
    )
    file("Request").write_text(expand(packet("Request", "op:@Str a:I b:I")))
    anchor = ".field public items:@Items"
    patch(
        "Player",
        anchor,
        anchor + """\n.field public transient bagServer:@Cloud
.field public transient bagLast:@Bag""",
    )
    path = file("Player")
    path.write_text(path.read_text() + expand(player_methods()))
    # WindowDeath calls SetAlive. Apply the most recent server spawn even if
    # the local dead timer hasn't advanced since the position update arrived.
    anchor = "iput v0, p0, @Player->invinc_timer_respawn:F"
    patch(
        "Player",
        anchor,
        anchor + """
    iget-object v1, p0, @Player->bagServer:@Cloud
    if-eqz v1, :local_revive
    invoke-virtual {p0}, @Player->TeleportToSpawn()V
    invoke-virtual {p0}, @Player->SendOutStatChange()V
    :local_revive""",
    )
    anchor = "iput-object v1, v0, @Screen->pendingLogin:@Initial"
    patch(
        "Screen",
        anchor,
        anchor + """
    iget-object v5, v4, @Client->cloud:@Cloud
    iget-object v6, v0, @Screen->my_char:@Player
    iput-object v5, v6, @Player->bagServer:@Cloud
    iput-object v3, v6, @Player->bagLast:@Bag
    if-eqz v5, :local_position
    invoke-virtual {v6, v3, v3}, @Player->SetSpawn(FF)V
    :local_position""",
    )
    anchor = "instance-of v5, v4, @Login"
    patch(
        "Screen",
        anchor,
        """instance-of v5, v4, @Bag
    if-eqz v5, :not_bag
    check-cast v4, @Bag
    iget-object v5, v0, @Screen->my_char:@Player
    invoke-virtual {v5, v4}, @Player->applyBag(@Bag)V
    iget-object v5, v0, @Screen->game_ui:@Hud
    iget-object v6, v5, @Hud->inventory_elder:@Elder
    iget v4, v4, @Bag->money:I
    invoke-virtual {v6, v4}, @Elder->SetGold(I)V
    iget-object v6, v5, @Hud->store_ui:@Store
    if-eqz v6, :store_done
    iget-object v4, v6, @Store->visible:Ljava/lang/Boolean;
    invoke-virtual {v4}, Ljava/lang/Boolean;->booleanValue()Z
    move-result v4
    if-eqz v4, :store_done
    invoke-virtual {v6}, @Store->RefreshWindows()V
    invoke-virtual {v6}, @Store->UpdateStoreBuyButton()V
    :store_done
    iget-object v5, v5, @Hud->inventory_container:@Container
    invoke-virtual {v5}, @Container->InventoryChanged()V
    goto/16 :goto_0
    :not_bag
    """ + anchor,
    )
    # A server announcement is an assignment, not a local equip toggle.
    # In particular, clearing an armor slot must not clear the held item.
    anchor = "invoke-virtual {v2, v4, v1}, @Player->ArmorEquipByPlayerPosID(@AssetB)Ljava/lang/Byte;"
    patch(
        "Screen",
        anchor,
        """iget-object v5, v0, @Screen->client:@Client
    iget-object v5, v5, @Client->cloud:@Cloud
    if-eqz v5, :lan_equip
    if-gez v1, :peer_armor
    invoke-virtual {v2, v4}, @Player->SetItemHeld(@Asset)V
    goto/16 :goto_3
    :peer_armor
    invoke-static {v1}, Ljava/lang/Byte;->valueOf(B)Ljava/lang/Byte;
    move-result-object v1
    invoke-virtual {v2, v1, v4}, @Player->SetArmorPos(Ljava/lang/Byte;@Asset)V
    goto/16 :goto_3
    :lan_equip
    """ + anchor,
    )
    anchor = "invoke-virtual {v0, v6}, @Screen->SetState(I)V"
    patch(
        "Screen",
        anchor,
        """iget-object v4, v0, @Screen->my_char:@Player
    iget-object v5, v4, @Player->bagServer:@Cloud
    if-eqz v5, :bag_ready
    iget-object v4, v4, @Player->bagLast:@Bag
    if-eqz v4, :cond_8
    :bag_ready
    """ + anchor,
    )
    anchor = "invoke-virtual {p0}, @Screen->CheckForMessages()V"
    patch(
        "Screen",
        anchor,
        """iget-object v0, p0, @Screen->my_char:@Player
    if-eqz v0, :check_network
    invoke-virtual {v0}, @Player->bagChanges()V
    :check_network
    """ + anchor,
    )
    anchor = "invoke-virtual {p0, p1, p2}, @Data->UpdatePlayerFromGame(@Player@Assets)V"
    patch(
        "Data",
        anchor,
        """iget-object v0, p1, @Player->bagServer:@Cloud
    if-eqz v0, :save_local
    return-void
    :save_local
    """ + anchor,
    )
    # Cloud pickups and container returns come only from Bag, not the delayed
    # collectable animation, local chat grants or rewarded ads.
    anchor = ".method public AddItemToCharInventory(SI)V\n    .locals 3"
    patch(
        "Elder",
        anchor,
        anchor + """
    iget-object v0, p0, @Elder->my_char:@Player
    iget-object v0, v0, @Player->bagServer:@Cloud
    if-eqz v0, :local_add
    return-void
    :local_add""",
    )
    anchor = "sget v1, Lcom/ackmi/the_hinterlands/entities/NPC$Dialogue;->ACTION_DAILY_PRIZE:I\n\n    if-ne v0, v1, :cond_4"
    patch(
        "Dialogue",
        anchor,
        anchor + """
    iget-object v0, p0, @Dialogue->game_ui:@Hud
    iget-object v0, v0, @Hud->my_char:@Player
    iget-object v0, v0, @Player->bagServer:@Cloud
    if-nez v0, :goto_0""",
    )
    # These operations are local-only on LAN. Use the same post-mutation
    # registers as the game and pass the requested item, never a resulting stack.
    for key, op, call, tmp, a, b in [
        ("Craft", "craft", "{v1, v2, v0}, @Items->AddItem(SS)V", "v3", "v2", "v0"),
        ("Store", "buy", "{v1, v0, v4}, @Items->AddItem(SS)V", "v2", "v0", "v4"),
        (
            "Store",
            "sell",
            "{v1, v0, v4}, @Items->RemoveNumberOfItem(SI)V",
            "v2",
            "v0",
            "v4",
        ),
        ("Elder", "move", "{v1, v2, v0}, @Items->MoveItem(II)V", "v3", "v2", "v0"),
    ]:
        anchor = "invoke-virtual " + call
        # The second MoveItem call is for a shared chest, not this bag.
        suffix = "\n\n    goto :goto_1" if op == "move" else ""
        patch(
            key,
            anchor + suffix,
            anchor + f"""
    iget-object v1, p0, @{key}->my_char:@Player
    const-string {tmp}, "{op}"
    invoke-virtual {{v1, {tmp}, {a}, {b}}}, @Player->bagRequest(@StrII)V""" + suffix,
        )
    anchor = "invoke-virtual {v9, v1, v2}, @Helper->IN_InventoryRemoveItem(SS)V"
    patch(
        "Player",
        anchor,
        anchor + """
    invoke-virtual {v0, v1, v2}, @Player->bagUse(II)V""",
    )
    anchor = "invoke-virtual {v0, v1, p1}, @Items->RemoveNumberOfItem(SI)V"
    patch(
        "Delete",
        anchor,
        anchor + """
    iget-object v0, p0, @Delete->this$0:@Elder
    iget-object v0, v0, @Elder->my_char:@Player
    invoke-virtual {v0, v1, p1}, @Player->bagDelete(II)V""",
    )
    path.write_text(path.read_text() + expand("""
.method public bagUse(II)V
    .locals 1
    const-string v0, "use"
    invoke-virtual {p0, v0, p1, p2}, @Player->bagRequest(@StrII)V
    return-void
.end method
.method public bagDelete(II)V
    .locals 1
    const-string v0, "delete"
    invoke-virtual {p0, v0, p1, p2}, @Player->bagRequest(@StrII)V
    return-void
.end method
"""))
