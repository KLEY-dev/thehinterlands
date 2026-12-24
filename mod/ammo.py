"""Chris sells pistol ammunition by the pack, but buys individual rounds."""


def install(root, expand, replace):
    npc = "Lcom/ackmi/the_hinterlands/entities/NPC;"
    loaded = "Lcom/ackmi/the_hinterlands/entities/NPC$NPCLoaded;"
    path = root / "entities/NPC$NPCLoaded.smali"
    anchor = (
        ".line 219\n    :cond_3\n    iget-object p1, p0, " + loaded + "->npc1:" + npc
    )
    path.write_text(
        replace(
            path.read_text(),
            anchor,
            f""" .line 219
    :cond_3
    const-string v0, "bullet_pistol"
    invoke-virtual {{p1, v0}}, @Assets->GetItemByName(@Str)@Asset
    move-result-object v0
    iget-object p1, p0, {loaded}->npc1:{npc}
    iget-object v2, p1, {npc}->items_sells:Ljava/util/ArrayList;
    invoke-virtual {{v2, v0}}, Ljava/util/ArrayList;->add(Ljava/lang/Object;)Z
    iget-object v2, p1, {npc}->items_sells_from_player:Ljava/util/ArrayList;
    sget-object v0, Ljava/lang/Boolean;->FALSE:Ljava/lang/Boolean;
    invoke-virtual {{v2, v0}}, Ljava/util/ArrayList;->add(Ljava/lang/Object;)Z""",
        )
    )

    path = root / "ui/StoreUI.smali"
    source = path.read_text()
    # items.bin offset 130. Keep the underlying asset and crafting yield intact.
    source += expand("""
.method public static packSize(S)S
    .locals 1
    const/16 v0, -32638
    if-ne p0, v0, :single
    const/16 v0, 15
    return v0
    :single
    const/4 v0, 1
    return v0
.end method

.method public static packPrice(@Asset)I
    .locals 2
    iget-short v0, p0, @Asset->id:S
    invoke-static {v0}, @Store->packSize(S)S
    move-result v0
    const/4 v1, 1
    if-eq v0, v1, :single
    const/16 v0, 30
    return v0
    :single
    iget v0, p0, @Asset->cost:I
    return v0
.end method

.method public static resale(@AssetF)F
    .locals 2
    iget-short v0, p0, @Asset->id:S
    invoke-static {v0}, @Store->packSize(S)S
    move-result v0
    const/4 v1, 1
    if-eq v0, v1, :single
    const/high16 v0, 0x3f800000
    return v0
    :single
    iget v0, p0, @Asset->cost:I
    int-to-float v0, v0
    mul-float/2addr v0, p1
    return v0
.end method
""")
    # Price row, funds check/deduction, and button state must agree.
    for dst, src in [("v8", "v4"), ("v1", "v0"), ("v0", "v0")]:
        old = expand(f"iget {dst}, {src}, @Asset->cost:I")
        assert old in source
        source = source.replace(
            old,
            expand(f"""invoke-static {{{src}}}, @Store->packPrice(@Asset)I
    move-result {dst}"""),
            1,
        )
    anchor = "move-result-object v12\n\n    .line 542"
    source = replace(
        source,
        anchor,
        """move-result-object v12
    iget-short v6, v4, @Asset->id:S
    invoke-static {v6}, @Store->packSize(S)S
    move-result v6
    const/4 v11, 1
    if-eq v6, v11, :single_label
    const-string v6, "15x "
    invoke-virtual {v6, v12}, @Str->concat(@Str)@Str
    move-result-object v12
    :single_label
    .line 542""",
    )
    anchor = "invoke-virtual {v2, v3, v4}, @Items->CanAddItem(SS)Z"
    source = replace(
        source,
        "const/4 v4, 0x1\n\n    " + anchor,
        """invoke-static {v3}, @Store->packSize(S)S
    move-result v4
    """ + anchor,
    )
    # Never turn a single sold bullet into a discounted pack in another shop.
    anchor = "if-nez v1, :cond_4\n\n    .line 727"
    source = replace(
        source,
        anchor,
        """if-nez v1, :cond_4
    iget-short v1, v0, @Asset->id:S
    invoke-static {v1}, @Store->packSize(S)S
    move-result v1
    if-ne v1, v4, :cond_4
    .line 727""",
    )
    for dst, src, shop, rate in [("v4", "v4", "v0", "v10"), ("v3", "v0", "p0", "v5")]:
        rate_load = f"""iget-object {rate}, {shop}, @Store->npc:{npc}

    iget {rate}, {rate}, {npc}->markup_from_player:F"""
        source = replace(
            source,
            f"""iget {dst}, {src}, @Asset->cost:I

    int-to-float {dst}, {dst}

    {rate_load}

    mul-float {dst}, {dst}, {rate}""",
            rate_load + f"""
    invoke-static {{{src}, {rate}}}, @Store->resale(@AssetF)F
    move-result {dst}""",
        )
    path.write_text(source)
