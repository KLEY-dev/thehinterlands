#!/bin/sh
# Requires apktool 2.4.1, a JVM, JPype1 and enjarify on PYTHONPATH.
set -eu
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
java -jar "$APKTOOL" d -r mod/input/original.bin -o "$tmp/game"
python mod/patch.py "$tmp/game"
python mod/tests/fixture.py "$tmp/game" "$tmp/fixture"
java -jar "$APKTOOL" b "$tmp/fixture" -o "$tmp/fixture.apk"
python -m enjarify.main --fast "$tmp/fixture.apk" -o "$tmp/fixture.jar"
python mod/backup_build.py "$tmp"
python mod/tests/check.py "$tmp/fixture.jar" "$tmp/classes"
