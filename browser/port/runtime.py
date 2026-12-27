"""Keep a compiled web runtime, not a second copy of every game resource."""
from pathlib import Path
import sys
import shutil
from zipfile import ZipFile, ZIP_DEFLATED
import json

port = Path(__file__).resolve().parent
site = port.parent / 'site/native'
web = port / 'build/dist/webapp'
archive = port / 'runtime.zip'
with ZipFile(port.parents[1] / 'mod/input/original.bin') as apk:
    if sys.argv[1:] == ['pack']:
        with ZipFile(archive, 'w', ZIP_DEFLATED) as bundle:
            mapping = {}
            for path in sorted(web.rglob('*')):
                if not path.is_file(): continue
                name = path.relative_to(web).as_posix()
                if name in apk.namelist() and path.read_bytes() == apk.read(name):
                    mapping[name] = name
                else:
                    bundle.write(path, name)
            bundle.writestr('apk-assets.json', json.dumps(mapping))
    elif sys.argv[1:] == ['install']:
        with ZipFile(archive) as bundle:
            assets = json.loads(bundle.read('apk-assets.json'))
            for name in set(bundle.namelist()) | set(assets):
                if name == 'apk-assets.json': continue
                target = (site / name).resolve()
                assert target.is_relative_to(site)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(apk.read(assets[name]) if name in assets else bundle.read(name))
        # Keep the browser shell editable without recompiling the Java game.
        for name in ('cloud.js', 'saves.js', 'controls.js'):
            shutil.copyfile(port / name, site / name)
        shutil.copytree(port / 'shell', site, dirs_exist_ok=True)
    else:
        sys.exit('runtime.py pack|install')
