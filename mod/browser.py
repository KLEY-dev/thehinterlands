"""Add a local bookmark to the native server browser and smooth cloud animals."""


def install(root, aliases, expand, replace):
    game = "Lcom/ackmi/the_hinterlands/"
    menu = game + "ui/newmenus/server_list/"
    aliases.update(
        Browser=menu + "ServerList;",
        Entry=menu + "ServerInfo;",
        Status=game + "CloudStatus;",
        Motion=game + "CloudMotion;",
        Handler=game + "networking2/ClientNetworkHelper;",
    )
    path = root / "ui/newmenus/server_list/ServerList.smali"
    text = path.read_text()
    anchor = ".field servers_info2:Ljava/util/ArrayList;"
    text = replace(
        text,
        anchor,
        anchor + """
.field private bookmark:@Entry
.field private status:@Status""",
    )
    # ConnectToMaster rebuilds the backing list on first entry and Refresh.
    # Insert before legacy discovery, so a master timeout cannot hide the row.
    anchor = "iput-object v0, p0, @Browser->servers_info2:Ljava/util/ArrayList;"
    text = replace(
        text,
        anchor,
        anchor + """
    invoke-direct {p0}, @Browser->addCloud()V""",
    )
    text += expand("""
.method private addCloud()V
    .locals 7
    new-instance v0, @Entry
    const-string v1, "cloud"
    const/16 v2, 0x1bb
    const-string v3, "HinterLands Cloud"
    const/4 v4, 0x0
    const/16 v5, 0xc
    sget-object v6, Ljava/lang/Boolean;->FALSE:Ljava/lang/Boolean;
    invoke-direct/range {v0 .. v6}, @Entry-><init>(@StrI@StrIILjava/lang/Boolean;)V
    sget-object v1, Ljava/lang/Boolean;->TRUE:Ljava/lang/Boolean;
    iput-object v1, v0, @Entry->pinged:Ljava/lang/Boolean;
    iput-object v0, p0, @Browser->bookmark:@Entry
    iget-object v2, p0, @Browser->servers_info2:Ljava/util/ArrayList;
    invoke-virtual {v2, v0}, Ljava/util/ArrayList;->add(Ljava/lang/Object;)Z
    invoke-virtual {p0, v1}, @Browser->ShowServers(Ljava/lang/Boolean;)V
    new-instance v0, @Status
    invoke-direct {v0}, @Status-><init>()V
    iput-object v0, p0, @Browser->status:@Status
    invoke-virtual {v0}, @Status->start()V
    return-void
.end method

.method private pollCloud()V
    .locals 4
    iget-object v0, p0, @Browser->status:@Status
    if-eqz v0, :done
    iget-boolean v1, v0, @Status->done:Z
    if-eqz v1, :done
    const/4 v1, 0x0
    iput-object v1, p0, @Browser->status:@Status
    iget-object v1, p0, @Browser->bookmark:@Entry
    iget v2, v0, @Status->ping:I
    if-eqz v2, :done
    iput v2, v1, @Entry->ping:I
    iget v2, v0, @Status->online:I
    iput v2, v1, @Entry->num_players:I
    iget v2, v0, @Status->capacity:I
    iput v2, v1, @Entry->max_players:I
    iget-boolean v2, v0, @Status->locked:Z
    invoke-static {v2}, Ljava/lang/Boolean;->valueOf(Z)Ljava/lang/Boolean;
    move-result-object v2
    iput-object v2, v1, @Entry->pwd:Ljava/lang/Boolean;
    sget-object v3, Ljava/lang/Boolean;->TRUE:Ljava/lang/Boolean;
    iput-object v3, p0, @Browser->server_updated:Ljava/lang/Boolean;
    :done
    return-void
.end method
""")
    anchor = "invoke-virtual {p0}, @Browser->ProcessMasterServerMessages()V"
    text = replace(
        text, anchor, anchor + "\n    invoke-direct {p0}, @Browser->pollCloud()V"
    )
    # Skip raw Kryo ping for the WebSocket row, including after sorting.
    anchor = ".method public PingServer(@EntryI)V\n    .locals 10"
    text = replace(
        text,
        anchor,
        anchor + """
    iget-object v0, p1, @Entry->ip:@Str
    const-string v1, "cloud"
    invoke-virtual {v1, v0}, @Str->equals(Ljava/lang/Object;)Z
    move-result v0
    if-eqz v0, :legacy_ping
    return-void
    :legacy_ping""",
    )
    # The list normally copies the port into global LAN host settings.
    for i in range(2):
        start = text.index(
            expand("    iget p1, p1, @Entry->port:I"),
            text.index(".method public Update(") if not i else end,
        )
        end = text.index("    invoke-static {p4}", start)
        chunk = text[start:end]
        chunk = expand(f"""    iget-object p2, p0, @Browser->bookmark:@Entry
    if-eq p1, p2, :skip_ports_{i}
""") + chunk + f"    :skip_ports_{i}\n"
        text = text[:start] + chunk + text[end:]
        end = start + len(chunk)
    path.write_text(text)
    for kind in ("LiveStock", "Trout", "Enemy"):
        aliases.update(
            Animal=game + "entities/mobs/" + kind + ";",
            Position=game + "networking2/RegisterClassesForKryo$" + kind + "UpdateUDP;",
        )
        smooth(root, kind, expand, replace)


def smooth(root, kind, expand, replace):
    helper = root / "networking2/ClientNetworkHelper.smali"
    anchor = "invoke-virtual {p1, v0}, @Position->UpdateEntity(Lcom/ackmi/the_hinterlands/entities/EntityNew;)V"
    helper.write_text(
        replace(
            helper.read_text(),
            anchor,
            """iget-object v1, p0, @Handler->client:@Client
    if-eqz v1, :apply_position
    iget-object v1, v1, @Client->cloud:@Cloud
    if-eqz v1, :apply_position
    invoke-virtual {v0, p1}, @Animal->cloudMove(@Position)V
    :apply_position
    """ + anchor,
        )
    )
    path = root / ("entities/mobs/" + kind + ".smali")
    text = path.read_text()
    index = text.index(".field ")
    text = (
        text[:index]
        + expand(".field private transient motion:@Motion\n")
        + text[index:]
    )
    text += expand("""
.method public cloudMove(@Position)V
    .locals 5
    iget-object v0, p0, @Animal->motion:@Motion
    if-nez v0, :existing
    new-instance v0, @Motion
    invoke-direct {v0}, @Motion-><init>()V
    iput-object v0, p0, @Animal->motion:@Motion
    :existing
    iget v1, p0, @Animal->x:F
    iget v2, p0, @Animal->y:F
    iget v3, p1, @Position->x:F
    iget v4, p1, @Position->y:F
    invoke-virtual {v0, v1, v2, v3, v4}, @Motion->receive(FFFF)V
    return-void
.end method
""")
    # Only interpolate sprite/health-bar draws, never physics or hit tests.
    for axis, horizontal in [("x", 1), ("y", 0)]:
        text += expand(f"""
.method public final render{axis}()F
    .locals 4
    iget-object v0, p0, @Animal->motion:@Motion
    if-nez v0, :cloud
    iget v0, p0, @Animal->{axis}:F
    return v0
    :cloud
    const/4 v1, {horizontal}
    invoke-static {{}}, Ljava/lang/System;->nanoTime()J
    move-result-wide v2
    invoke-virtual {{v0, v1, v2, v3}}, @Motion->sample(ZJ)F
    move-result v0
    return v0
.end method
""")
    path.write_text(text)
    for name in ([kind, "EnemyTar", "EnemyBat"] if kind == "Enemy" else [kind]):
        import re

        path = root / ("entities/mobs/" + name + ".smali")
        owner = "Lcom/ackmi/the_hinterlands/entities/mobs/" + name + ";"

        def draw(match):
            return re.sub(
                rf"iget ([vp]\d+), p0, {re.escape(owner)}->([xy]):F",
                lambda field: expand(
                    f"invoke-virtual {{p0}}, @Animal->render{field[2]}()F\n    move-result {field[1]}"
                ),
                match[0],
            )

        original = path.read_text()
        updated = re.sub(
            r"(?ms)^\.method public Draw\(.*?^\.end method", draw, original
        )
        assert updated != original, name
        path.write_text(updated)
