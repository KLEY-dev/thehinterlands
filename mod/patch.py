"""Patch an apktool 2.4.1 -r decode of the repository's 0.449 APK."""

import sys
import handshake
import cloud
import inventory
import swords
import ammo
from pathlib import Path

root = Path(sys.argv[1]) / "smali/com/ackmi/the_hinterlands"
paths = dict(
    Server="networking2/ServerGame",
    Auth="networking2/Auth",
    Login="networking2/Login",
    DeviceKey="networking2/DeviceKey",
    Registry="networking2/RegisterClassesForKryo",
    Teams="networking2/Teams",
    Player="entities/PlayerNew",
    Conn="networking2/PlayerConnHinterLands",
    World="world/prebox2d/World_2015_07_26",
    Quad="world/prebox2d/OwnedQuad",
    Instance="ingame/GameInstance",
    Screen="ingame/GameScreen",
    Data="tools/SavedGameData",
    Social="ui/WindowSocialFullScreen",
    Chat="ui/Chat",
)
for key, name in dict(
    Initial="PlayerInitial",
    Change="PlayerTeamChange",
    Text="NetText2",
    Claim="QuadOwnClaim",
    Release="QuadOwnRelease",
).items():
    paths[key] = "networking2/RegisterClassesForKryo$" + name
aliases = {
    key: "Lcom/ackmi/the_hinterlands/" + path + ";" for key, path in paths.items()
}
aliases.update(
    Str="Ljava/lang/String;",
    Peer="Lcom/ackmi/basics/networking/ServerMultiplayerBase$PlayerConnection;",
    Message="Lcom/ackmi/basics/networking/NetworkingOther$Message;",
    Client="Lcom/ackmi/basics/networking/ClientMultiplayerBase;",
    Sig="Ljava/security/Signature;",
    Builder="Landroid/security/keystore/KeyGenParameterSpec$Builder;",
    Prefs="Lcom/badlogic/gdx/Preferences;",
    Base="Lcom/ackmi/basics/networking/ServerMultiplayerBase;",
    Network="Lcom/ackmi/basics/networking/NetworkingOther;",
    Input="Lcom/esotericsoftware/kryo/io/Input;",
    Output="Lcom/esotericsoftware/kryo/io/Output;",
    Kryo="Lcom/esotericsoftware/kryo/Kryo;",
)


def expand(text):
    for name, descriptor in aliases.items():
        text = text.replace("@" + name, descriptor)
    assert "@" not in text, text
    return text


def file(key):
    return root / (paths[key] + ".smali")


def replace(text, old, new, count=1):
    old = expand(old)
    assert text.count(old) == count, old
    return text.replace(old, expand(new))


def splice(text, start, end, body):
    i = text.index(expand(start))
    j = text.index(expand(end), i)
    return text[:i] + expand(body) + "\n\n    " + text[j:]


for name in ("Teams", "Login", "Auth", "DeviceKey"):
    file(name).write_text(
        expand(Path(__file__).with_name(name + ".smali.in").read_text())
    )
for key, old, new in [
    ("Conn", ".field player:", ".field pendingColor:B\n\n.field player:"),
    ("World", ".field seed:I", ".field public seed:I"),
]:
    file(key).write_text(replace(file(key).read_text(), old, new))

data = file("Data").read_text()
# A recreated world with the same name and seed should start unclaimed.
anchor = "invoke-virtual {p1}, @World->DeleteWorld()V"
data = replace(
    data,
    anchor,
    anchor + """
    invoke-static {p1}, @Teams->worldPrefs(@World)@Prefs
    move-result-object v1
    invoke-interface {v1}, @Prefs->clear()V
    invoke-interface {v1}, @Prefs->flush()V""",
)
file("Data").write_text(data)

# Reuse the game's existing owned-quad snapshot format, including the full editor
# list. The Android host shares NetworkingOther.kryo, not the standalone wrapper.
s = file("Server").read_text()
for action in ("Load", "Save"):
    index = s.index(".method public " + action + "ServerStuff()V")
    tail = splice(
        s[index:],
        "sget-object v0, Lcom/ackmi/basics/common/Game;->IS_STANDALONE:",
        "invoke-virtual {p0}, @Server->" + action + "PlayerQuads()V",
        "iget-boolean v0, p0, @Server->server_loaded:Z\n    "
        + ("if-nez" if action == "Load" else "if-eqz")
        + " v0, :cond_0",
    )
    s = s[:index] + tail
s = splice(
    s,
    "new-instance v2, Ljava/io/FileInputStream;",
    "const-class v3, [Lcom/ackmi/the_hinterlands/world/prebox2d/OwnedQuad$OwnedQuadNetwork;",
    """invoke-static {p0}, @Teams->prefs(@Server)@Prefs
    move-result-object v2
    const-string v3, "claims"
    invoke-interface {v2, v3}, @Prefs->getString(@Str)@Str
    move-result-object v2
    invoke-virtual {v2}, @Str->length()I
    move-result v3
    if-eqz v3, :goto_1
    const/4 v3, 0x2
    invoke-static {v2, v3}, Landroid/util/Base64;->decode(@StrI)[B
    move-result-object v2
    invoke-direct {v1, v2}, @Input-><init>([B)V
    iget-object v2, p0, @Server->networking_other:@Network
    iget-object v2, v2, @Network->kryo:@Kryo""",
)
# Saving zero entries is essential: the last release must clear the previous snapshot.
index = s.index(".method public SavePlayerQuads()V")
tail = replace(s[index:], "if-lez v2, :cond_4", "")
tail = splice(
    tail,
    "new-instance v2, Ljava/io/FileOutputStream;",
    ":try_end_0",
    """const/16 v2, 0x400
    const/4 v4, -0x1
    invoke-direct {v1, v2, v4}, @Output-><init>(II)V
    iget-object v2, p0, @Server->networking_other:@Network
    iget-object v2, v2, @Network->kryo:@Kryo
    invoke-virtual {v2, v1, v3}, @Kryo->writeObject(@OutputLjava/lang/Object;)V
    invoke-virtual {v1}, @Output->toBytes()[B
    move-result-object v2
    const/4 v4, 0x2
    invoke-static {v2, v4}, Landroid/util/Base64;->encodeToString([BI)@Str
    move-result-object v2
    invoke-static {p0}, @Teams->prefs(@Server)@Prefs
    move-result-object v1
    const-string v4, "claims"
    invoke-interface {v1, v4, v2}, @Prefs->putString(@Str@Str)@Prefs
    invoke-interface {v1}, @Prefs->flush()V""",
)
s = s[:index] + tail
# The server thread may receive a join before the first game update. Wait until
# the world has been restored before consuming network messages.
s = replace(
    s, ".field public server_loaded:Z", ".field public volatile server_loaded:Z"
)
s = replace(
    s,
    "invoke-virtual {p0}, @Server->CheckForMessages()V",
    """iget-boolean v0, p0, @Server->server_loaded:Z
    if-eqz v0, :waiting_for_world
    invoke-virtual {p0}, @Server->CheckForMessages()V
    :waiting_for_world""",
)
for op in ("SetOwnerOnline(@Player)V", "AddEditor(@Str)V", "RemoveEditor(@Str)V"):
    s = replace(
        s,
        "@Quad->" + op,
        "@Quad->" + op + "\n    invoke-virtual {v8}, @Server->SavePlayerQuads()V",
    )
index = s.index(expand("@Quad->RemoveOwner(@Player)Z"))
place = s.index("    iget-object v1, v8,", index)
s = (
    s[:place]
    + expand("    invoke-virtual {v8}, @Server->SavePlayerQuads()V\n")
    + s[place:]
)
for kind in ("Claim", "Release"):
    anchor = "check-cast v0, @" + kind
    s = replace(
        s,
        anchor,
        anchor + """
    if-eqz v1, :cond_0
    iget-object v2, v1, @Conn->player:@Player
    if-eqz v2, :cond_0
    iget-object v2, v2, @Player->device_hashkey:@Str
    if-eqz v2, :cond_0
    iput-object v2, v0, @""" + kind + "->device_hashkey:@Str",
    )
# No offline lease expiry or playtime-based refresh on reconnect.
s = splice(
    s,
    "iget-object v3, v2, @Quad->owner_device_hashkey:@Str",
    ":cond_0\n    add-int/lit8 v1, v1, 0x1",
    "",
)
instance = replace(
    file("Instance").read_text(),
    "invoke-virtual {p0, p1}, @Instance->UpdateOwnedQuadsOnServer(F)V",
    "nop",
)
file("Instance").write_text(instance)

# Trust the connection for actions, not the player byte in the user message.
s = replace(
    s,
    "check-cast v2, @Initial",
    """check-cast v2, @Initial
    iget-object v3, v2, @Initial->device_hashkey:@Str
    if-eqz v3, :cond_0
    invoke-virtual {v3}, @Str->length()I
    move-result v3
    if-eqz v3, :cond_0""",
)
anchor = "invoke-virtual {v8, v3}, @Server->GotInitialPlayerData(Lcom/ackmi/basics/networking/ServerMultiplayerBase$PlayerConnection;)V"
s = replace(
    s,
    anchor,
    anchor + "\n    invoke-static {v8, v1, v2}, @Teams->restore(@Server@Conn@Initial)V",
)
s = splice(
    s,
    'const-string v1, "ServerGame: got a message of type: PlayerTeamChange"',
    ":cond_42\n",
    """iget-object v2, v0, Lcom/ackmi/basics/networking/NetworkingOther$Message;->object:Ljava/lang/Object;
    check-cast v2, @Change
    iget-object v2, v2, @Change->new_team:Ljava/lang/Byte;
    invoke-static {v8, v1, v2}, @Teams->request(@Server@ConnLjava/lang/Byte;)V
    goto/16 :goto_0""",
)
s = replace(
    s,
    "check-cast v2, @Text",
    """check-cast v2, @Text
    iget-object v3, v2, @Text->text:@Str
    invoke-static {v8, v1, v3}, @Teams->command(@Server@Conn@Str)Z
    move-result v3
    if-nez v3, :cond_0""",
)
file("Server").write_text(s)

# Self updates can't use SetTeamColor: the local row has a dropdown, not a
# remote player's color badge. Consume Changed() to avoid echoing server replies.
aliases.update(
    Row="Lcom/ackmi/the_hinterlands/ui/WindowSocialFullScreen$WindowSocialPlayerRow;",
    Drop="Lcom/ackmi/basics/ui/DropDownResponsive;",
)
social = file("Social").read_text()
social += expand("""
.method public applyMyTeam(@Player)V
    .locals 2
    iget-object v0, p0, @Social->row_my_char:@Row
    if-eqz v0, :done
    iget-object v0, v0, @Row->dd_my_team:@Drop
    if-eqz v0, :done
    iget-object v1, p1, @Player->team:Ljava/lang/Byte;
    invoke-virtual {v1}, Ljava/lang/Byte;->byteValue()B
    move-result v1
    if-ltz v1, :done
    const/4 p1, 0x6
    if-gt v1, p1, :done
    invoke-virtual {v0, v1}, @Drop->SelectItem(I)V
    invoke-virtual {v0}, @Drop->Changed()Z
    :done
    return-void
.end method
""")
social = replace(
    social,
    "iput-object p1, p0, @Social->row_my_char:@Row",
    """iput-object p1, p0, @Social->row_my_char:@Row
    iget-object v0, p0, @Social->game_screen:@Screen
    iget-object v0, v0, @Screen->my_char:@Player
    invoke-virtual {p0, v0}, @Social->applyMyTeam(@Player)V""",
)
screen = file("Screen").read_text()
# A failed Wi-Fi host used to replace the saved ID with a desktop test name.
screen = splice(
    screen,
    "sput v2, @Screen->char_count:I\n\n    .line",
    ":cond_1\n    new-instance v0, Ljava/lang/StringBuilder;",
    "",
)
anchor = "iget-byte v4, v1, @Change->id:B"
screen = replace(
    screen,
    anchor,
    anchor + """
    iget-object v5, v0, @Screen->my_char:@Player
    iget-byte v6, v5, @Player->id_byte:B
    if-ne v4, v6, :remote_team
    iget-object v1, v1, @Change->new_team:Ljava/lang/Byte;
    iput-object v1, v5, @Player->team:Ljava/lang/Byte;
    iget-object v1, v0, @Screen->game_ui:Lcom/ackmi/the_hinterlands/ingame/GameUI;
    if-eqz v1, :cond_8
    iget-object v1, v1, Lcom/ackmi/the_hinterlands/ingame/GameUI;->window_social:@Social
    if-eqz v1, :cond_8
    invoke-virtual {v1, v5}, @Social->applyMyTeam(@Player)V
    goto/16 :goto_3
    :remote_team""",
)
file("Screen").write_text(screen)
# Replace the obsolete lease readout, leaving the localized ownership text intact.
for path, text, reg, count in [
    (file("Social"), social, "v0", 2),
    (root / "ingame/GameUI.smali", (root / "ingame/GameUI.smali").read_text(), "p1", 1),
]:
    old = """iget-short REG, REG, @Quad->minutes_till_expired_per_owner:S

    invoke-static {REG}, Lcom/ackmi/basics/common/Constants;->GetHoursAndMinsFromMins(I)@Str

    move-result-object REG""".replace("REG", reg)
    path.write_text(replace(text, old, f'const-string {reg}, "Permanent"', count))

handshake.install(file, replace, expand)
cloud.install(root, aliases, expand, replace)
inventory.install(root, aliases, expand, replace)
swords.install(root, expand, replace)
ammo.install(root, expand, replace)

# Restored files live in app-private storage on every Android version.
game = root.parent / "basics/common/Game.smali"
anchor = ".method public static SD_PRESENT()Ljava/lang/Boolean;\n    .locals 5"
game.write_text(
    replace(
        game.read_text(),
        anchor,
        anchor + """
    sget-object v0, Lcom/badlogic/gdx/Gdx;->app:Lcom/badlogic/gdx/Application;
    check-cast v0, Landroid/content/Context;
    invoke-static {v0}, Lcom/ackmi/the_hinterlands/Vault;->internal(Landroid/content/Context;)Z
    move-result v0
    if-eqz v0, :original_storage
    sget-object v0, Ljava/lang/Boolean;->FALSE:Ljava/lang/Boolean;
    return-object v0
    :original_storage""",
    )
)

# Only the Cloud server can authorize a visitor standing on a claimed chest.
# Keep vanilla's ownership check for LAN/offline and every non-chest action.
aliases["Interact"] = "Lcom/ackmi/the_hinterlands/ui/InteractWithWorldUI;"
interact = root / "ui/InteractWithWorldUI.smali"
check = """.line 1358
    invoke-virtual {p0}, @Interact->InOwnedTileCantInteract()Ljava/lang/Boolean;"""
request = """.line 1361
    iget-object v5, p0, @Interact->client_network_helper:@Handler"""
text = replace(
    interact.read_text(),
    check,
    """iget-object v5, p0, @Interact->client_network_helper:@Handler
    if-eqz v5, :vanilla_chest
    iget-object v5, v5, @Handler->client:@Client
    if-eqz v5, :vanilla_chest
    iget-object v5, v5, @Client->cloud:@Cloud
    if-nez v5, :request_chest
    :vanilla_chest
    """ + check,
)
interact.write_text(replace(text, request, ":request_chest\n    " + request))

# Vanilla /kill calls ordinary Damage, which can be absorbed by spawn
# protection or a shield. Mark only that local call (not /hurt or PvP)
# and enter the original lethal-hit path with exactly the remaining HP.
file("Chat").write_text(
    replace(
        file("Chat").read_text(),
        """iget-short v0, p1, @Player->health:S

    mul-int/lit8 v0, v0, 0xa

    invoke-virtual {p1, v0, v4}, @Player->Damage(IB)V""",
        """const/4 v0, -0x1
    invoke-virtual {p1, v0, v4}, @Player->Damage(IB)V""",
    )
)
entry = ".method public Damage(IB)V\n    .locals 7"
player = replace(
    file("Player").read_text(),
    entry,
    entry + """
    const/16 v0, -0x7a
    if-ne p2, v0, :ordinary_damage
    const/4 v0, -0x1
    if-ne p1, v0, :ordinary_damage
    const/4 v5, 0x3
    iget-byte v0, p0, @Player->state:B
    if-eq v0, v5, :cond_e
    iget-short p1, p0, @Player->health:S
    if-lez p1, :cond_e
    const/16 v1, -0x7e
    const/4 v2, 0x0
    const/4 v3, 0x0
    const/4 v4, 0x1
    goto/16 :apply_damage
    :ordinary_damage""",
)
# Both DamageByPlayer and its downstream Damage reject hits with a UI open.
# Only skip that check on the Cloud gameplay clone. Keep the actual UI state
# for input and networking, and leave hit and respawn timers on both paths.
for reject in (":cond_1", ":cond_e"):
    menu = """iget-byte v0, p0, @Player->UI_open_type:B

    sget-byte v1, @Player->UI_OPEN_NONE:B

    if-ne v0, v1, """ + reject
    player = replace(
        player,
        menu,
        """iget-object v0, p0, @Player->bagServer:@Cloud
    if-nez v0, :check_respawn
    """ + menu + "\n    :check_respawn",
    )
anchor = ".line 7543\n    :cond_8"
file("Player").write_text(replace(player, anchor, anchor + "\n    :apply_damage"))
