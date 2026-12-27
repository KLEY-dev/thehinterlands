"""Compile the launcher and recovery helpers into a secondary DEX."""

import os
from pathlib import Path
import struct
import subprocess
import sys


def compile_java(tmp):
    classes = tmp / "classes"
    # AndroidKeyStore code lives in the primary smali DEX. Compile-only stub.
    stub = tmp / "DeviceKey.java"
    stub.write_text(
        """package com.ackmi.the_hinterlands.networking2;
public final class DeviceKey { public static java.security.KeyPair get() { throw new AssertionError(); } }"""
    )
    compiler = ["java", "-jar", os.environ["ECJ"]] if "ECJ" in os.environ else ["javac"]
    subprocess.run(
        [
            *compiler,
            "-source",
            "1.6",
            "-target",
            "1.6",
            "-encoding",
            "UTF-8",
            "-proc:none",
            "-bootclasspath",
            os.environ["ANDROID_JAR"],
            "-d",
            classes,
            stub,
            *sorted(Path(__file__).with_name("backup").glob("*.java")),
        ],
        check=True,
    )
    (classes / "com/ackmi/the_hinterlands/networking2/DeviceKey.class").unlink()
    return classes


def dex(tmp):
    classes = compile_java(tmp)
    output = tmp / "classes2.dex"
    subprocess.run(
        [
            "java",
            "-jar",
            os.environ["DX_JAR"],
            "--dex",
            "--output=" + str(output),
            classes,
        ],
        check=True,
    )
    return output.read_bytes()


def launcher(data):
    # Pinned 0.449 binary XML. Append a UTF-16 string without renumbering resource
    # IDs. Move the launcher filter to BackupActivity; keep MainActivity private.
    assert len(data) == 6104 and struct.unpack_from("<IIIII", data, 12) == (
        3336,
        65,
        0,
        0,
        288,
    )
    xml = bytearray(data)

    def put(offset, value):
        struct.pack_into("<I", xml, offset, value)

    names = ["com.ackmi.the_hinterlands.BackupActivity"]
    if os.environ.get("SIDE_BY_SIDE") == "1":
        # A new test certificate cannot upgrade previous builds. Give this build its own
        # application ID, provider authority and label, not new Java class names.
        names.extend(
            [
                "com.ackmi.hinterlands_live",
                "com.ackmi.hinterlands_live.com.squareup.picasso",
                "HinterLands Live",
            ]
        )

        def string_attr(offset, old, index):
            assert struct.unpack_from("<I", xml, offset + 16)[0] == old
            struct.pack_into("<III", xml, offset + 8, index, 0x03000008, index)

        manifest = 3460 + 36
        package = next(
            offset
            for offset in range(manifest, manifest + 20 * 8, 20)
            if struct.unpack_from("<I", xml, offset + 16)[0] == 46
        )
        string_attr(package, 46, 66)
        string_attr(5792 + 36 + 40, 48, 67)
        string_attr(4896 + 36 + 20, 2131230734, 68)
        string_attr(5072 + 36, 2131230734, 68)
    offsets = bytearray()
    extra = bytearray()
    for name in names:
        offsets += struct.pack("<I", 3336 - 288 + len(extra))
        extra += struct.pack("<H", len(name)) + name.encode("utf-16le") + bytes(2)
    extra += bytes(-len(extra) % 4)
    put(12, 3336 + len(offsets) + len(extra))
    put(16, 65 + len(names))
    put(28, 288 + len(offsets))
    put(3460 + 36 + 16, 111)  # versionCode
    main = bytearray(xml[5072:5208] + xml[5428:5452])
    struct.pack_into("<I", main, 36 + 2 * 20 + 16, 0)  # exported=false
    put(5072 + 36 + 20 + 8, 65)  # raw string and typed value must agree
    put(5072 + 36 + 20 + 16, 65)
    result = (
        xml[:296] + offsets + xml[296:3344] + extra + xml[3344:5452] + main + xml[5452:]
    )
    struct.pack_into("<I", result, 4, len(result))
    return result


if __name__ == "__main__":
    compile_java(Path(sys.argv[1]))
