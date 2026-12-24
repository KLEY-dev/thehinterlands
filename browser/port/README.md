# Browser target for the extracted game

`runtime.zip` contains the compiled TeaVM program and browser libraries. `python3 browser/port/runtime.py install` assembles the playable files in `browser/site/native/` using the original asset bytes in `mod/input/original.bin`. Serve the site over HTTP, not `file://`. The output directory is generated and ignored. Standard Wrangler commands do the install automatically.

The files in `shell/` provide the HTML entry point, fullscreen controls and Home Screen manifest. `runtime.py install` copies them over the compiled bundle, so changing these files does not require a new TeaVM runtime. `CompileWeb` copies the same shell for browser tests.

## Rebuild

From the repository root with Java 21, Gradle 8.14.3, Python 3.11 and the APKTool and Enjarify versions in `.github/workflows/port.yml`:

```sh
python3 ios/prepare.py --vanilla-web
gradle -p browser/port translate
npm install --prefix browser --no-save --ignore-scripts playwright-core@1.57.0
java -cp browser/port/build/classes/java/main:browser/port/build/portable/game.jar:browser/port/build/portable/test-api.jar port.Parity | grep '^HinterLands: physics' > browser/port/build/reference.txt
node browser/port/check.mjs
python3 browser/port/runtime.py pack
python3 browser/port/runtime.py install
```

The check needs desktop Chrome. It compares 12 livestock damage cases (three species, two directions, grounded or airborne) against the original JVM classes using the raw float bits for dimensions and velocities. It then launches the actual game and waits for its `LoadingScreen` to construct `AllMenus`. It clicks through single player, creates a character and a world, then drags the original on-screen joystick and requires a change in the character’s world X coordinate. It then saves with Ctrl+S, reloads the browser and re-enters the saved world without recreating the character. After reload it checks inventory, crafting, the map/player list, shield, wheel, the three pickers and light/heavy attacks via real keyboard and mouse events. This does not test every mechanic. CI publishes a runtime archive and screenshots for inspection; it never deploys or updates the checked-in bundle.

## Port boundaries

- `ios/prepare.py` validates the pinned APK, runs `browser/port/prepare.py` only in web mode to extract the Java game with Android Cloud client patches while retaining the original in-process single-player host. `Offline` and `ApiAdapter` adapt a separate jar. The Android, iOS and server builds do not use it.
- `WebLauncher` binds the existing platform interface to libGDX WebGL. The APK's incremental startup path avoids sleeping on the browser's animation frame. Java file streams use the TeaVM virtual filesystem. `LocalSaves` uses the APK’s save routines, mirrors `/games/ackmi/thehinterlands` except the generated `mm_world` backdrop into IndexedDB, and restores those files before `Game.create()`. `saves.js` commits a snapshot and its revision in one transaction. A stale tab cannot overwrite a more recent save. Preferences remain separate from game files.
- `controls.js` captures PC input between frames. `Desktop` and `Slots` use the original camera, HUD, inventory and quick-select methods. `Offline` lets mouse sword attacks through the on-screen-controls check and combines F with both the shield button and the vanilla middle-mouse guard, so world clicks cannot start light or heavy attacks while blocking. It removes the 14 ms frame-time floor from `Game.render` only: at 144 Hz the floor turned one second into 2.016 seconds of gameplay. The APK's long-frame cap, animation durations, damage and mining logic stay intact.
- `Catalog` decodes `tiles.bin` and `items.bin` at build time with the original Kryo and libGDX, requires a lossless field round trip through JSON, then supplies those records to the original `ExternalAssetManager`. The rest of the loading code stays in the game. The web build does not use the server's reduced inventory catalog.
- `cloud.js` uses a same-origin WebSocket with subprotocol `hinterlands.cloud4`. The Worker enforces the configured world password and the usual signed player login. A non-exportable P-256 private key in IndexedDB identifies the browser account. `Transport` feeds the Android Cloud decoder and the APK's original message queue. `CloudStatus` reads `/health` instead of starting a raw Kryonet discovery thread. LAN, hosting, Android identity imports and the developer Box2D test screen are not supported.

## Two-player browser check

After installing the runtime and Playwright as above, run `npx wrangler dev --local --port 8791` with a disposable local world and no password. In another terminal run `node browser/port/cloud-check.mjs`. Two separate Chrome instances enter through the server list, receive the world and each other's profile, and test chat. A `/kill` on the disposable first character exercises floating damage text. Inspect `browser/port/build/damage.png` and `peer.png`. The Worker password and protocol checks are also covered by `npm test`.
