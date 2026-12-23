"""Apply the Android Cloud client patches only to the browser extraction."""

import runpy
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "mod"))


def patch(decoded):
    root = decoded / "smali/com/ackmi/the_hinterlands"
    # The in-process host must keep the original single-player protocol, not
    # the Android LAN server's signature challenge or account preferences.
    original = {
        root / name: (root / name).read_text()
        for name in (
            "networking2/ServerGame.smali",
            "networking2/RegisterClassesForKryo.smali",
            "networking2/PlayerConnHinterLands.smali",
            "ingame/GameInstance.smali",
            "../basics/common/Game.smali",
            "world/prebox2d/World_2015_07_26.smali",
        )
    }
    sys.argv = ["patch.py", str(decoded)]
    mod = runpy.run_path(str(ROOT / "mod/patch.py"))
    expand, replace, file = (mod[n] for n in ("expand", "replace", "file"))
    for path, text in original.items():
        path.write_text(text)
    for name in ("Auth", "Teams", "DeviceKey"):
        file(name).unlink()
    data = file("Data").read_text()
    start = data.index(expand("    invoke-static {p1}, @Teams->worldPrefs"))
    end = data.index("->flush()V", start) + len("->flush()V")
    file("Data").write_text(data[:start] + data[end:])

    # Only Cloud sends a Login envelope. WebCrypto supplies the proof after
    # the normal allowlisted codec strips offline inventory from the profile.
    screen = file("Screen").read_text()
    anchor = "iput-object v1, v0, @Screen->pendingLogin:@Initial"
    screen = replace(
        screen,
        anchor,
        """iget-object v5, v4, @Client->cloud:@Cloud
    if-nez v5, :browser_cloud
    invoke-virtual {v4, v1, v3}, @Client->OUT_SendReliable(Ljava/lang/Object;B)V
    goto :browser_sent
    :browser_cloud
    """ + anchor,
    )
    anchor = (
        "invoke-virtual {v4, v5, v3}, @Client->OUT_SendReliable(Ljava/lang/Object;B)V"
    )
    screen = replace(screen, anchor, anchor + "\n    :browser_sent")
    start = screen.index(expand(".method private answer(@Login)V"))
    end = screen.index(".end method", start)
    screen = screen[:start] + expand(""".method private answer(@Login)V
    .locals 3
    iget-object v0, p0, @Screen->pendingLogin:@Initial
    if-eqz v0, :done
    const/4 v1, 0x0
    iput-object v1, p0, @Screen->pendingLogin:@Initial
    iput-object v0, p1, @Login->profile:@Initial
    invoke-static {}, Lport/Transport;->identity()@Str
    move-result-object v0
    iget-object v2, p0, @Screen->my_char:@Player
    iput-object v0, v2, @Player->device_hashkey:@Str
    iget-object v0, p0, @Screen->client:@Client
    invoke-virtual {v0, p1, v1}, @Client->OUT_SendReliable(Ljava/lang/Object;B)V
    :done
    return-void
""") + screen[end:]
    file("Screen").write_text(screen)

    # Keep the native Cloud bookmark, not raw Kryonet master discovery.
    path = root / "ui/newmenus/server_list/ServerList.smali"
    text = path.read_text()
    start = text.index(expand("invoke-direct {p0}, @Browser->addCloud()V"))
    end = text.index(".end method", start)
    path.write_text(
        text[:start]
        + expand("invoke-direct {p0}, @Browser->addCloud()V\n    return-void\n")
        + text[end:]
    )
    path = root / "../basics/networking/kryonet/ClientMultiplayerKryo.smali"
    text = path.read_text()
    for name in ("Setup", "Disconnect", "Dispose"):
        call = expand("invoke-super {p0}, @Client->" + name + "()V")
        start = text.index(call) + len(call)
        text = (
            text[:start]
            + "\n    return-void\n"
            + text[text.index(".end method", start) :]
        )
    start = text.index(":local", text.index("->open("))
    text = text[:start] + expand(""":local
    invoke-virtual {p0}, @Client->Disconnected()V
    return-void
""") + text[text.index(".end method", start) :]
    path.write_text(text)

    # Keep the Android decoder, Ready handling and original inbound queue.
    path = root / "networking2/Cloud.smali"
    text = path.read_text().replace("Lokhttp3/WebSocketListener;", "Ljava/lang/Object;")
    text = text.replace(expand(".field private volatile socket:@Socket"), "")
    start = text.index(".method public open(")
    end = text.index(".method private failed()")
    text = text[:start] + expand(""".method public open(@Str@Str)V
    .locals 0
    invoke-static {p0, p1, p2}, Lport/Transport;->open(@Cloud@Str@Str)V
    return-void
.end method
.method public stop()V
    .locals 0
    invoke-static {p0}, Lport/Transport;->stop(@Cloud)V
    return-void
.end method
.method public send(Ljava/lang/Object;)V
    .locals 1
    iget-object v0, p0, @Cloud->writer:@Json
    invoke-static {v0, p1}, @Codec->encode(@JsonLjava/lang/Object;)@Str
    move-result-object v0
    if-eqz v0, :done
    invoke-static {p0, v0}, Lport/Transport;->send(@Cloud@Str)V
    :done
    return-void
.end method
""") + text[end:]
    start = text.index(".method public onFailure(")
    text = text[:start] + text[text.index(".method public onMessage(", start) :]
    before, receive = text.split(".method public onMessage(")
    receive = receive.replace(expand("@Socket@Str)"), expand("@Str)")).replace(
        "p2", "p1"
    )
    text = before + ".method public onMessage(" + receive
    text = text.replace(".method private failed()", ".method public failed()").replace(
        "invoke-direct {p0}, " + expand("@Cloud->failed()"),
        "invoke-virtual {p0}, " + expand("@Cloud->failed()"),
    )
    path.write_text(text)


if __name__ == "__main__":
    patch(Path(sys.argv[1]))
