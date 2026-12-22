"""Round trip the production backup format and restore the LAN identity."""

from pathlib import Path
from tempfile import TemporaryDirectory
import jpype as j


def backup(first, identity, session, signed, auth):
    C = j.JClass
    archive = C("com.ackmi.the_hinterlands.Archive")
    recovery = C("com.ackmi.the_hinterlands.Recovery")
    File = C("java.io.File")
    stream = C("java.io.ByteArrayInputStream")
    account = recovery.issue(first).encode()
    password = j.JString("test backup passphrase").toCharArray()
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        files = {
            "saves/survival/players/player1.plr": b"character-data",
            "saves/creative/worlds/w1/data": bytes(range(256)) * 640,
            "prefs/.ackmi_the_hinterlands.xml": b"game settings",
            "prefs/f582b508-6572-3c61-b122-aa6613bcf2ce.xml": b"teams",
            "settings/prefs.json": b"{}",
        }
        for path, data in files.items():
            target = root / path
            target.parent.mkdir(exist_ok=True, parents=True)
            target.write_bytes(data)
        roots = C("java.util.HashMap")()
        for name in ("saves", "prefs", "settings"):
            roots.put(name, File(str(root / name)))
        out = C("java.io.ByteArrayOutputStream")()
        assert archive.write(out, password, account, roots) == len(files)
        content = bytes(out.toByteArray())
        assert b"character-data" not in content and bytes(account) not in content
        assert bytes(archive.read(stream(content), password, None)) == bytes(account)
        for bad, pw in [
            (content, j.JString("wrong password").toCharArray()),
            (content[:-1], password),
            (content[:-1] + bytes([content[-1] ^ 1]), password),
        ]:
            try:
                archive.read(stream(bad), pw, None)
            except j.JException:
                pass
            else:
                raise AssertionError("Invalid backup accepted")
        home = root / "no_backup"
        stage = home / "incoming"
        disk = root / "files"

        def store():
            return C("com.ackmi.the_hinterlands.SaveFiles")(
                File(str(disk)), File(str(home))
            )

        prior = disk / "games/ackmi/thehinterlands/survival/players/player1.plr"
        prior.parent.mkdir(parents=True)
        prior.write_bytes(b"old save")
        home.mkdir()
        (home / "login").write_bytes(b"old login")
        settings = root / "shared_prefs/.ackmi_the_hinterlands.xml"
        settings.parent.mkdir()
        settings.write_bytes(b"old settings")
        (settings.parent / "unrelated.xml").write_bytes(b"other")
        restored = recovery.read(
            archive.read(stream(content), password, File(str(stage)))
        )
        assert all((stage / path).read_bytes() == data for path, data in files.items())
        # Simulate process death after swapping files but before confirming the new key.
        for commit in (False, True):
            if commit:
                archive.read(stream(content), password, File(str(stage)))
            (stage / "login").write_bytes(b"wrapped credential")
            store().install()
            if commit:
                store().commit()
            store().recover()
            assert prior.read_bytes() == (b"character-data" if commit else b"old save")
            assert (home / "login").read_bytes() == (
                b"wrapped credential" if commit else b"old login"
            )
            assert settings.read_bytes() == (
                b"game settings" if commit else b"old settings"
            )
            assert (settings.parent / "unrelated.xml").read_bytes() == b"other"
            assert (disk / "assets/data/prefs.json").exists() == commit
            assert not stage.exists() and not (home / "previous").exists()
    active = recovery.class_.getDeclaredField("active")
    active.setAccessible(True)
    key = recovery.class_.getDeclaredField("pair")
    key.setAccessible(True)
    active.set(None, restored)
    delegate = key.get(restored)
    c = session()
    packet = signed(c, delegate)
    assert len(packet.publicKey) > 182 and packet.profile.device_hashkey == identity
    assert auth.verify(c, packet) and packet.profile.device_hashkey == identity
    assert not auth.verify(session(), packet)
    c = session()
    packet = signed(c, delegate)
    packet.publicKey[182] ^= 1
    assert not auth.verify(c, packet)
    print(
        "Encrypted backup, password, truncation, tamper, file restore, rollback and LAN recovery passed"
    )
    return delegate
