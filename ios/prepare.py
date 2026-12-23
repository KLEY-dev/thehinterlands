"""Rebuild the portable 0.449 classes and assets, never Android binaries."""

import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
WEB = sys.argv[1:] == ["--vanilla-web"]
OUT = ROOT / ("browser/port/build/portable" if WEB else "ios/build/portable")
APK = ROOT / "mod/input/original.bin"
GAME = "com/ackmi/the_hinterlands/"
BRIDGE = "Lport/Platform;"


def adapt(name, code):
    # RoboVM has no HotSpot Cleaner. Let the runtime release direct buffers.
    if name == "com/esotericsoftware/kryo/util/UnsafeUtil.smali":
        code, count = re.subn(
            r"(?ms)^(\.method public static releaseBuffer\(Ljava/nio/ByteBuffer;\)V).*?^\.end method",
            r"""\1
    .locals 0
    return-void
.end method""",
            code,
        )
        assert count == 1
    # The optional raw-address streams require HotSpot's DirectBuffer.
    # Fail explicitly if selected; never attempt a read/write at address 0.
    if name in (
        "com/esotericsoftware/kryo/io/UnsafeMemoryInput.smali",
        "com/esotericsoftware/kryo/io/UnsafeMemoryOutput.smali",
    ):
        code, count = re.subn(
            r"(?ms)^\.method private updateBufferAddress\(\)V.*?^\.end method",
            """.method private updateBufferAddress()V
    .locals 1
    new-instance v0, Ljava/lang/UnsupportedOperationException;
    invoke-direct {v0}, Ljava/lang/UnsupportedOperationException;-><init>()V
    throw v0
.end method""",
            code,
        )
        assert count == 1
    # On a new install LoadSavedGameData saves defaults before the constructor
    # initializes json_prefs. Don't dereference the still-null companion object.
    if name == GAME + "tools/SavedGameData.smali":
        call = (
            "invoke-virtual {v0}, L" + GAME + "externalfiles/JsonPrefs;->SavePrefs()V"
        )
        assert code.count(call) == 1
        code = code.replace(
            call, "if-eqz v0, :prefs_pending\n    " + call + "\n    :prefs_pending"
        )
    # libGDX local files are sandboxed on iOS. No external SD mount.
    if name == "com/ackmi/basics/common/Game.smali":
        code, count = re.subn(
            r"(?ms)^\.method public static SD_PRESENT\(\).*?^\.end method",
            """.method public static SD_PRESENT()Ljava/lang/Boolean;
    .locals 1
    sget-object v0, Ljava/lang/Boolean;->FALSE:Ljava/lang/Boolean;
    return-object v0
.end method""",
            code,
        )
        assert count == 1
    if not WEB and name == GAME + "ingame/GameScreen.smali":
        code, count = re.subn(
            r"    check-cast v3, Landroid/content/Context;\s+invoke-static \{v3\}, Lcom/ackmi/the_hinterlands/Vault;->login\(Landroid/content/Context;\)",
            "    invoke-static {}, " + BRIDGE + "->login()",
            code,
        )
        assert count == 1
    for android in ("Base64", "Log"):
        code = code.replace("Landroid/util/" + android + ";", BRIDGE)
    if "Landroid/" in code or "Lcom/badlogic/gdx/backends/android/" in code:
        raise ValueError("Android dependency in " + name)
    return code


def extract(decoded, tmp):
    src = decoded / "smali"
    dest = tmp / "portable"
    dest.mkdir()
    shutil.copytree(decoded / "unknown", dest / "unknown")
    for resource in ("apktool.yml", "AndroidManifest.xml", "resources.arsc"):
        shutil.copy(decoded / resource, dest)
    for package in (
        "com/ackmi",
        "com/esotericsoftware",
        "org",
        "aurelienribon",
        "com/badlogic/gdx",
    ):
        for path in (src / package).rglob("*.smali"):
            name = path.relative_to(src).as_posix()
            if name.startswith(GAME):
                part = name[len(GAME) :]
                if part.startswith(("ads/", "clients/", "networking2/DeviceKey.smali")):
                    continue
                if "/" not in part and not part.startswith(
                    ("StringConstants", "TestingTween", "TheHinterLandsConstants")
                ):
                    continue
            if name.startswith("com/badlogic/gdx/backends/"):
                continue
            target = dest / "smali" / name
            target.parent.mkdir(exist_ok=True, parents=True)
            target.write_text(adapt(name, path.read_text()))
    if WEB:
        return dest
    # JVM-only linkage for Cloud. The native build uses upstream OkHttp.
    for name in ("WebSocketListener", "WebSocket", "Response"):
        path = Path("okhttp3") / (name + ".smali")
        (dest / "smali" / path.parent).mkdir(exist_ok=True)
        shutil.copy(src / path, dest / "smali" / path)
    return dest


def main():
    if (
        hashlib.sha256(APK.read_bytes()).hexdigest()
        != "21ce189cf919b81770f7f4f9bb62fb3428a845c7e580598a7c1403282a826c90"
    ):
        sys.exit("Use the pinned 0.449 input")
    apktool = ["java", "-jar", os.environ["APKTOOL"]]
    with tempfile.TemporaryDirectory() as work:
        tmp = Path(work)
        decoded = tmp / "original"
        subprocess.run([*apktool, "d", "-r", APK, "-o", decoded], check=True)
        if WEB:
            subprocess.run([sys.executable, ROOT / "browser/port/prepare.py", decoded], check=True)
        if not WEB:
            subprocess.run([sys.executable, ROOT / "mod/patch.py", decoded], check=True)
        port = extract(decoded, tmp)
        subprocess.run([*apktool, "b", port, "-o", tmp / "classes.apk"], check=True)
        from enjarify.main import translate, writeToJar, options

        classes, errors = translate(
            (port / "build/apk/classes.dex").read_bytes(), opts=options.NONE
        )
        if errors:
            sys.exit(str(errors)[:1500])
        gdx = {
            k: classes.pop(k)
            for k in list(classes)
            if k.startswith(("com/badlogic/gdx/", "okhttp3/"))
        }
        OUT.mkdir(exist_ok=True, parents=True)
        # The iOS target uses upstream gdx and its iOS native libraries.
        # Keep the APK's matching Java API only for the offline smoke test.
        writeToJar(OUT / "test-api.jar", gdx)
        writeToJar(OUT / "game.jar", classes)
        if (OUT / "resources").exists():
            shutil.rmtree(OUT / "resources")
        shutil.copytree(decoded / "assets", OUT / "resources")
        print(len(classes), "game/library classes;", len(gdx), "test-only API classes")


if __name__ == "__main__":
    main()
