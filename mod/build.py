"""Build an unsigned APK from the pinned original without repackaging resources."""

import backup_build
import hashlib
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import zipfile

mod = Path(__file__).resolve().parent
original = mod / "input" / "original.bin"
digest = "21ce189cf919b81770f7f4f9bb62fb3428a845c7e580598a7c1403282a826c90"
if hashlib.sha256(original.read_bytes()).hexdigest() != digest:
    sys.exit("Expected the unmodified 0.449 input APK")
if len(sys.argv) != 3:
    sys.exit("Usage: python mod/build.py apktool_2.4.1.jar output-unsigned.apk")
apktool = ["java", "-jar", sys.argv[1]]
with tempfile.TemporaryDirectory() as tmp:
    secondary = backup_build.dex(Path(tmp))
    decoded = Path(tmp) / "game"
    subprocess.run([*apktool, "d", "-r", original, "-o", decoded], check=True)
    subprocess.run([sys.executable, mod / "patch.py", decoded], check=True)
    subprocess.run(
        [*apktool, "b", decoded, "-o", Path(tmp) / "rebuilt.apk"], check=True
    )
    dex = (decoded / "build/apk/classes.dex").read_bytes()
    with zipfile.ZipFile(original) as src, zipfile.ZipFile(sys.argv[2], "x") as out:
        for item in src.infolist():
            if item.filename in {
                "META-INF/MANIFEST.MF",
                "META-INF/CERT.RSA",
                "META-INF/CERT.SF",
            }:
                continue
            data = dex if item.filename == "classes.dex" else src.read(item)
            if item.filename == "AndroidManifest.xml":
                data = backup_build.launcher(data)
            item.extra = b""
            if item.compress_type == zipfile.ZIP_STORED:
                # Align uncompressed entries including resources.arsc on four bytes.
                pad = -(out.fp.tell() + 30 + len(item.filename.encode())) % 4
                if pad:
                    item.extra = struct.pack("<HH", 0xFFFF, pad) + bytes(pad)
            out.writestr(item, data)
        out.writestr("classes2.dex", secondary, zipfile.ZIP_DEFLATED)
