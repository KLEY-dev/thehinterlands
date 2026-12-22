"""Wire the verified login envelope into the original Kryo game loop."""


def install(file, replace, expand):
    registry = file("Registry").read_text()
    anchor = 'const-string p1, "RegisterClassesforKryo1: finished registering classes"'
    registry = replace(
        registry,
        anchor,
        """iget-object v0, p0, @Registry->networking_other:@Network
    const-class v1, @Login
    invoke-virtual {v0, p1, v1}, @Network->RegisterClassForKryo(@KryoLjava/lang/Class;)V
    """ + anchor,
    )
    file("Registry").write_text(registry)

    conn = file("Conn").read_text()
    conn = replace(
        conn,
        ".field pendingColor:B",
        """.field pendingColor:B
.field challenge:[B
.field issued:J
.field verified:Z""",
    )
    file("Conn").write_text(conn)

    # Leave public server discovery intact; no gameplay until proof succeeds.
    server = file("Server").read_text()
    anchor = """iget-object v2, v0, @Message->object:Ljava/lang/Object;

    instance-of v2, v2, @Initial"""
    server = replace(
        server,
        anchor,
        """invoke-static {v8, v1, v0}, @Auth->route(@Server@Conn@Message)Z
    move-result v2
    if-eqz v2, :cond_0
    """ + anchor,
    )
    anchor = "new-instance v2, @Initial"
    server = replace(
        server,
        anchor,
        """iget-boolean v2, v1, @Conn->verified:Z
    if-eqz v2, :cond_0
    """ + anchor,
    )
    file("Server").write_text(server)

    screen = file("Screen").read_text()
    screen = replace(
        screen,
        ".field public my_char:@Player",
        """.field public my_char:@Player
.field private pendingLogin:@Initial""",
    )
    # Hold the initial character until the host sends a fresh nonce.
    screen = replace(
        screen,
        "invoke-virtual {v4, v1, v3}, @Client->OUT_SendReliable(Ljava/lang/Object;B)V",
        """iput-object v1, v0, @Screen->pendingLogin:@Initial
    new-instance v5, @Login
    invoke-direct {v5}, @Login-><init>()V
    invoke-virtual {v4, v5, v3}, @Client->OUT_SendReliable(Ljava/lang/Object;B)V""",
    )
    anchor = "instance-of v4, v4, Lcom/ackmi/the_hinterlands/networking2/RegisterClassesForKryo$PlayerPosInitial;"
    screen = replace(
        screen,
        anchor,
        """instance-of v5, v4, @Login
    if-eqz v5, :not_login
    check-cast v4, @Login
    invoke-direct {v0, v4}, @Screen->answer(@Login)V
    goto/16 :goto_0
    :not_login
    """ + anchor,
    )
    screen += expand("""
.method private answer(@Login)V
    .locals 5
    iget-object v0, p0, @Screen->pendingLogin:@Initial
    if-eqz v0, :done
    const/4 v1, 0x0
    iput-object v1, p0, @Screen->pendingLogin:@Initial
    iget-object v2, p0, @Screen->client:@Client
  :start
    sget-object v3, Lcom/badlogic/gdx/Gdx;->app:Lcom/badlogic/gdx/Application;
    check-cast v3, Landroid/content/Context;
    invoke-static {v3}, Lcom/ackmi/the_hinterlands/Vault;->login(Landroid/content/Context;)Ljava/security/KeyPair;
    move-result-object v3
    iget-object v4, p1, @Login->nonce:[B
    invoke-static {v3, v4, v0}, @Auth->sign(Ljava/security/KeyPair;[B@Initial)@Login
    move-result-object v3
    iget-object v4, p0, @Screen->my_char:@Player
    iget-object v0, v0, @Initial->device_hashkey:@Str
    iput-object v0, v4, @Player->device_hashkey:@Str
    invoke-virtual {v2, v3, v1}, @Client->OUT_SendReliable(Ljava/lang/Object;B)V
  :end
    .catch Ljava/lang/Exception; {:start .. :end} :failed
    .catch Ljava/lang/LinkageError; {:start .. :end} :failed
  :done
    return-void
  :failed
    const-string v0, "Hinterlands"
    const-string v1, "Device signature unavailable. Login cancelled."
    invoke-static {v0, v1}, Landroid/util/Log;->e(@Str@Str)I
    invoke-virtual {v2}, @Client->Disconnect()V
    return-void
.end method
""")
    file("Screen").write_text(screen)

    # Commands need exact names: the ordinary public chat filter replaces some
    # substrings even inside otherwise valid character names.
    chat = file("Chat").read_text()
    anchor = 'const-string v3, "/collectables"'
    chat = replace(
        chat,
        anchor,
        """const-string v3, "/helpworld"
    invoke-virtual {p1, v3}, @Str->equals(Ljava/lang/Object;)Z
    move-result v3
    if-nez v3, :team_command
    const-string v3, "/online"
    invoke-virtual {p1, v3}, @Str->equals(Ljava/lang/Object;)Z
    move-result v3
    if-nez v3, :team_command
    const-string v3, "/accept "
    invoke-virtual {p1, v3}, @Str->startsWith(@Str)Z
    move-result v3
    if-nez v3, :team_command
    const-string v3, "/deny "
    invoke-virtual {p1, v3}, @Str->startsWith(@Str)Z
    move-result v3
    if-eqz v3, :ordinary_chat
    :team_command
    iget-object v3, p0, @Chat->client_helper:Lcom/ackmi/the_hinterlands/networking2/ClientNetworkHelper;
    invoke-virtual {v3, p1}, Lcom/ackmi/the_hinterlands/networking2/ClientNetworkHelper;->OUT_Text2(@Str)V
    goto/16 :goto_d
    :ordinary_chat
    """ + anchor,
    )
    file("Chat").write_text(chat)
