#!/bin/sh
# Offline integration check using the same JVM toolchain as mod/tests/test.sh.
set -eu
cd "$(dirname "$0")/.."
python3 ios/prepare.py
out=ios/build/portable
python3 mod/backup_build.py "$out"
python3 - "$out" <<'PY'
import os,sys,subprocess
out=sys.argv[1]
cc=['java','-jar',os.environ['ECJ']] if 'ECJ' in os.environ else ['javac']
subprocess.run(cc+['-source','1.8','-target','1.8','-bootclasspath',os.environ['ANDROID_JAR'],'-proc:none','-cp',out+'/game.jar:'+out+'/test-api.jar','-d',out+'/classes','ios/src/Platform.java','ios/test/SpriteBatch.java'],check=True)
PY
python3 ios/smoke.py "$out/classes" "$out/game.jar" "$out/test-api.jar"
