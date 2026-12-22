#!/bin/bash
# Build locally only. No upload, signing credentials, or App Store submission.
set -euo pipefail
cd "$(dirname "$0")"
if [[ $(uname -s) != Darwin ]]; then
    echo 'Kompilacja dla iPhone wymaga systemu macOS z Xcode.' >&2
    exit 1
fi
xcrun --sdk iphoneos --show-sdk-path
export JAVA_HOME="$(/usr/libexec/java_home -v 17)"
if ! command -v gradle >/dev/null; then
    echo 'Potrzebny jest Gradle 8.x w PATH.' >&2
    exit 1
fi
gradle --no-daemon -Dorg.gradle.jvmargs=-Xmx5g --max-workers=3 --stacktrace -Probovm.iosSkipSigning=true createIPA 2>&1 | tee build-ios.log
ipa=$(find build/robovm -name '*.ipa' -type f -print -quit)
if [[ -z "$ipa" ]]; then
    echo 'Nie znaleziono IPA. Sprawdź build-ios.log.' >&2
    exit 1
fi
unzip -tq "$ipa"
unzip -Z1 "$ipa" | grep -E '^Payload/[^/]+\.app/(Hinterlands|assets/data/prefs.json)$'
echo "Wynik do podpisania i testów: $ipa"
