"""Package just the Mac project, after preparing the pinned portable game."""

from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
ios = root / "ios"
core = ios / "build/portable"
archive = root / "Hinterlands-iOS-project.zip"
original = root / "mod/input/original.bin"
with ZipFile(original) as apk:
    assets = [
        f for f in apk.namelist() if f.startswith("assets/") and not f.endswith("/")
    ]
    for name in assets:
        if (
            apk.read(name)
            != (core / "resources" / name.removeprefix("assets/")).read_bytes()
        ):
            raise ValueError(name)

with ZipFile(archive, "w", ZIP_DEFLATED) as out:
    base = "Hinterlands-iOS/"
    for name in [
        "README.md",
        "build.gradle",
        "settings.gradle",
        "robovm.xml",
        "Info.plist.xml",
        "build-mac.sh",
    ]:
        out.write(ios / name, base + "ios/" + name)
    for path in sorted((ios / "src").glob("*.java")):
        out.write(path, base + "ios/src/" + path.name)
    for name in ["CloudMotion.java", "CloudStatus.java", "Recovery.java"]:
        out.write(root / "mod/backup" / name, base + "mod/backup/" + name)
    out.write(core / "game.jar", base + "ios/portable/game.jar")
    for name in assets:
        rel = "resources/" + name.removeprefix("assets/")
        out.write(core / rel, base + "ios/portable/" + rel)
print(archive.name, len(assets), "verified assets")
