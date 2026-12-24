"""Shared 0.449 combat and Cloud Swordmaster UI patches for APK and web."""


def install(root, expand, replace):
    player = root / "entities/PlayerNew.smali"
    source = player.read_text()
    # Keep fractional base damage until vanilla applies its attack multipliers
    # and converts the hit to an integer. Don't halve a second hand's bonus.
    start = source.index(".method public GetTotalDamage()V")
    end = source.index(".end method", start)
    method = source[start:end]
    for r in ("v0", "v1"):
        method = replace(
            method,
            f"""iget-short {r}, {r}, @Asset->damage:S

    int-to-float {r}, {r}""",
            f"""invoke-static {{{r}}}, @Player->weaponDamage(@Asset)F
    move-result {r}""",
        )
    source = source[:start] + method + source[end:]
    source += expand("""
.method public static weaponDamage(@Asset)F
    .locals 3
    iget-short v0, p0, @Asset->damage:S
    int-to-float v0, v0
    # items.bin: wood through diamond at offsets 27,31,...,51.
    iget-short v1, p0, @Asset->id:S
    const/16 v2, -32741
    sub-int/2addr v1, v2
    if-ltz v1, :done
    const/16 v2, 24
    if-gt v1, v2, :done
    and-int/lit8 v1, v1, 3
    if-nez v1, :done
    const/high16 v2, 0x3f000000
    mul-float/2addr v0, v2
    :done
    return v0
.end method

.method public swordSold(@Asset)Z
    .locals 3
    const/4 v0, 0x0
    iget-object v1, p0, @Player->bagLast:@Bag
    if-eqz v1, :done
    iget v1, v1, @Bag->soldSwords:I
    if-eqz v1, :done
    iget-short v2, p1, @Asset->id:S
    # Tolen 1..13 use bits 0..12; Tara 1..2 use bits 13..14.
    add-int/lit16 v2, v2, 32605
    if-ltz v2, :done
    const/16 p1, 13
    if-lt v2, p1, :check
    add-int/lit8 v2, v2, -36
    if-lt v2, p1, :done
    const/16 p1, 15
    if-ge v2, p1, :done
    :check
    shr-int/2addr v1, v2
    and-int/lit8 v0, v1, 1
    :done
    return v0
.end method
""")
    player.write_text(source)
    info = root / "ui/inventory/ItemInfoDialog.smali"
    source = info.read_text()
    start = source.index(".method public AddTextsForSword(")
    info.write_text(
        source[:start]
        + replace(
            source[start:],
            """iget-short v2, p1, @Asset->damage:S

    invoke-virtual {v0, v2}, Ljava/lang/StringBuilder;->append(I)Ljava/lang/StringBuilder;""",
            """invoke-static {p1}, @Player->weaponDamage(@Asset)F
    move-result v2
    invoke-virtual {v0, v2}, Ljava/lang/StringBuilder;->append(F)Ljava/lang/StringBuilder;""",
        )
    )

    store = root / "ui/StoreUI.smali"
    source = store.read_text()
    anchor = ".line 633\n    iget v1, v0, @Asset->cost:I"
    source = replace(
        source,
        anchor,
        """iget-object v1, p0, @Store->my_char:@Player
    invoke-virtual {v1, v0}, @Player->swordSold(@Asset)Z
    move-result v1
    if-nez v1, :cond_4
    """ + anchor,
    )
    anchor = ".line 669\n    iget-object v1, p0, @Store->my_char:@Player"
    window = "Lcom/ackmi/the_hinterlands/ui/StoreUI$WindowStore;"
    button = "Lcom/ackmi/basics/ui/ButtonNew;"
    text = "Lcom/ackmi/basics/ui/Text;"
    source = replace(
        source,
        anchor,
        anchor
        + """
    invoke-virtual {v1, v0}, @Player->swordSold(@Asset)Z
    move-result v1
    if-eqz v1, :available
    iget-object v0, p0, @Store->inventory_store:WINDOW
    iget-object v0, v0, WINDOW->btn_buy_sell:BUTTON
    iget-object v1, p0, @Store->inventory_store:WINDOW
    iget-object v1, v1, WINDOW->color_invalid:Lcom/badlogic/gdx/graphics/Color;
    iput-object v1, v0, BUTTON->color:Lcom/badlogic/gdx/graphics/Color;
    iget-object v0, v0, BUTTON->textfield:TEXT
    const-string v1, "Sold out"
    invoke-virtual {v0, v1}, TEXT->SetText(@Str)V
    return-void
    :available
    iget-object v1, p0, @Store->my_char:@Player""".replace("WINDOW", window)
        .replace("BUTTON", button)
        .replace("TEXT", text),
    )
    store.write_text(source)
