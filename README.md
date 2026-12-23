# The HinterLands 0.449

**[Download Hinterlands.apk](./Hinterlands.apk?raw=true)** — the only APK to install for both Cloudflare multiplayer and LAN. Future updates replace this file.

**[Download Hinterlands.ipa](./Hinterlands.ipa?raw=true)** — unsigned iPhone test build; sign it for your device before installing. See [iOS notes](ios/README.md).

**Cloud-4 v108 — HinterLands Cloud** is a side-by-side test build (`com.ackmi.hinterlands_cloud`) with the same signing certificate as v106. Update v106 or v107 in place. **Keep v105 installed.** The new app uses separate private saves and a separate Android Keystore. To keep your character, claims and server inventory, make a verified backup in v105 and restore it in HinterLands Cloud **before playing**. Without a restore, the same name will be a different account. Deploy the matching Worker for the 12-player cap and updated movement. Install v108 for NPC animation, enemy smoothing and warm latency measurement. No world reset is required.

## Browser port (experimental)

Open `/play` → **Launch browser preview** or go directly to `/native/` after deploying. This is a TeaVM build of the extracted Java game, not an emulator or a separate implementation of gameplay. The APK's own `Game.render`, screens, input, sprite batches and world generation run on the browser libGDX backend. Desktop WebGL is recommended. The first launch builds the menu world locally and may pause for several seconds. Characters and worlds are stored on this computer in IndexedDB, separate from the Android emulator. Reopen Single Player with the same site and browser profile to continue. The game autosaves roughly every 30 seconds while playing. Before reloading or closing the tab, press **Ctrl+S** (Mac: **⌘S**) and wait for confirmation. Private browsing, browser storage eviction or clearing site data can remove progress. Single-player saves do not sync to the server.

**Multiplayer:** Multi Player → Play Game → create or select a character → select **HinterLands Cloud** → right arrow. The browser and Android share the Cloud world. Your browser account is **separate** from Android: the same name does not transfer inventory or ownership. Keep the same browser profile and origin; clearing site data also deletes the account key. No browser support for Android backup/restore, LAN or hosting. Use HTTPS or localhost for WebCrypto.

**PC controls:** Scroll down to zoom out, up to zoom in. Press **E** for inventory, **C** for crafting or **Tab** for the map and player list. Press the same key again to close the menu. Hold **F** to block, left-click to attack with a sword or use a tool, and right-click for a super attack. Select **1** tools/weapons, **2** blocks/items or **3** consumables. Double-tap a number to open its original item picker. Empty slots need a matching inventory item.

`npm run dev` and the Wrangler deploy build use Python 3 to unpack the checked-in compiled runtime and original APK resources. [Build and test details](browser/port/README.md). Native Android and iOS releases are separate.

### Android emulator fallback

Open [the launcher](https://thehinterlands.enclave-empire.workers.dev/play) after deploying this Worker, or use `npm run dev` and visit `/play`. **Android emulator fallback → Launch emulator** opens [Vetro](https://github.com/1vcian/Vetro) in a top-level tab, so browser storage and WebAssembly threads do not depend on a third-party iframe. This runs a virtual Android 15 tablet on the PC, not a remote streamed session or a JavaScript version of the game. Select **Play** inside the APK's own launcher. Mouse clicks and drags act as touches.

- Chrome or Edge is recommended. Firefox defaults to **Single-core compatibility mode** (`cpus=1`), which avoids Vetro’s parallel core worker failure (`vetro.mjs:1585:24` in build `322dba121799`). If Android stops, close its tab and launch again with this option checked. This can be slower. It does not clear storage.
- Use a normal (not private) window, WebGL 2, at least 8 GB RAM, and several GB of free storage. The Android image and its cache can exceed the private-mode quota, causing an Android disk I/O error or `pm: inaccessible or not found`. The first visit downloads roughly 0.9 GB and can take minutes. Phone browsers are unsupported. The page does not begin that download before you click.
- Android is **offline** in this configuration. Cloud multiplayer, LAN hosting and Google services are not provided by the launcher. Browser saves live in the emulator site's storage, not on your phone or in the Worker. Clearing it can erase them. Treat the emulator as a third-party environment: do not import sensitive backups or credentials.
- The public APK and `browser/catalog.json` are pinned to the same Git revision in `browser/site/android/release.js`. Vetro checks the size, SHA-256 and Android package before installing. To change the APK, publish a matching catalog and binary together first, then bump the pinned revision and app ID. Use `npm test` to check consistency. The emulator and Android system image come from Vetro, not this repository. No Android image is bundled in the Worker.
- `GET /play` serves the launcher. WebSocket upgrades on `/play` still go to the native multiplayer server with the existing password and protocol checks. `/health` remains JSON.

## Keep saves across an uninstall (Android 6+)

1. Leave your working app and its data intact. Install the new app alongside it. Do not uninstall or clear data to resolve a signature error. A backup cannot reconstruct a key that is already gone.
2. In the **old app**, save and exit the game, then reopen it. On the launch screen choose **Back up**, select a **new file in Documents** on your phone (not in an app-specific folder), and enter a strong, unique password of at least 12 characters twice. Wait for **Verified backup**. Keep the `.hlb` file and password separately. This is a manual snapshot; make another after playing. Keep the previous verified copy until the next one succeeds.
3. In **HinterLands Cloud**, choose **Restore** before playing, select your own `.hlb` file, enter the password and confirm replacement. **Restore replaces local saves, game settings and the active login; it does not merge.** Back up any current data first. Tap **Close**, reopen and select **Play**. Check your characters and worlds. Use the same character name and world address to reconnect to your server inventory.

The file covers the active survival and creative save tree (characters, offline inventories and local/hosted worlds), game preferences, LAN team records and an authorized recovery login. Cloud worlds, bags, claims and positions remain on the server, not in the file. Restored logins require an updated Worker or updated LAN host. The original login still works on the original installation. Never share the file and password: together they grant the same access. There is no password reset or remote revocation of an exported backup.

Backups use Android’s document picker, no new storage permission or upload service. Choose local Documents rather than a cloud provider to keep the file on the phone. On older devices the game may use writable shared storage; backups follow the active save location, not unused copies on other volumes. Restored saves use internal storage. Allow room for the incoming files alongside existing saves. Limit: 1 GiB of game files, 50,000 files. Before relying on this test build, try the restore on a spare device while retaining the original installation.

## Deploy the server

The project root contains the complete Worker project; there is no phone host, VM, Pages site, external database or Android build step on Cloudflare. Deploying replaces the current `thehinterlands` Worker. Save any existing manual code first.

1. For a private world, set a **Worker runtime secret** named `WORLD_PASSWORD` before exposing the route (Settings → Variables and Secrets). Choose up to 32 printable ASCII characters without leading/trailing spaces. Without this secret anyone can enter, claim land or take vacant team colors. Use trusted players only.
2. For Git builds, get `worker/`, `browser/site/`, `wrangler.jsonc`, `package.json` and `package-lock.json` onto the configured production branch (`main`). An Arena working branch alone does not update production. In Workers Builds select repository root `/`, Node 22.22 or newer, build `npm run build`, deploy `npm run deploy`. The build is only a dry run. The deploy token must have permission to deploy Workers and the Durable Object migration. Alternatively, from a local checkout logged into the correct Cloudflare account, use `npm ci`, `npm test`, `npm run build`, `npx wrangler login` and `npm run deploy`.
3. Check the deployment log for **WORLDS → HinterlandsWorld**, a SQLite-backed Durable Object created by the v1 migration. Do not delete the namespace or reset the migration when updating. Check Settings → Domains & Routes and enable `thehinterlands.enclave-empire.workers.dev` if still disabled (`workers_dev` is true in the config).
4. Visit https://thehinterlands.enclave-empire.workers.dev/health and check `protocol: cloud-4`, `inventory: world-account-character`, `deathDrops: true`, `capacity: 12` and `passwordRequired`. The public health endpoint has no player keys or passwords. The game uses `wss://thehinterlands.enclave-empire.workers.dev/play`, not HTTP polling or a raw TCP port.

## Restart a hosted world (optional, host only)

The restart control is **disabled by default**. In Cloudflare → Workers & Pages → `thehinterlands` → Settings → Variables and Secrets, add a **Secret** named `RESTART_TOKEN`. Use a password manager to generate a random 48-character alphanumeric value (accepted: 32–256 visible ASCII characters without spaces). Never reuse `WORLD_PASSWORD`, commit the token or give it to players. Remove the secret to disable the control. Changing Worker settings can itself require a deployment; schedule that separately.

Once this Worker and secret are deployed, open `https://thehinterlands.enclave-empire.workers.dev/admin` over HTTPS. Enter the restart token, acknowledge disconnections, press **Restart world**, then confirm. Opening or refreshing the page does not restart anything. A 404 means the control is unavailable; a 403 means the token was rejected.

This restarts the **Cloud world**, not the Cloudflare infrastructure. It saves current player positions and game time, reloads from the same SQLite database, and disconnects that world's clients, including pending logins. Rejoin normally. Builds, claims, inventories and chests persist. **Pick up loose items (including death drops) first**: drops, mobs, projectiles and pending requests are temporary. No APK change is needed.

## Wipe a hosted world (optional, host only)

A **wipe is permanent**, unlike a restart. It disconnects everyone on HinterLands Cloud, restores its original map (not a new random seed) and resets terrain, buildings, chests and contents, plants, claims, teams, beds, positions, in-game time, and **all characters’ server inventories, equipment and gold**. Players rejoin with starter items. It does not erase account keys, local single-player saves, the archived save or Worker settings. There is no undo in the admin panel.

Wipes are disabled by default. In Cloudflare → Workers & Pages → `thehinterlands` → Settings → Variables and Secrets, add a **Secret** named `WIPE_TOKEN`. Generate a new random 48-character alphanumeric value. It must differ from both `RESTART_TOKEN` and `WORLD_PASSWORD`. Never share it or put it in a URL. Remove `WIPE_TOKEN` to disable wiping without disabling restarts.

Open [World controls](https://thehinterlands.enclave-empire.workers.dev/admin), expand **Wipe world · permanent**, enter the wipe token, type exactly `WIPE cloud` as shown, then click **Wipe world** and confirm. Opening the page, deploying code and configuring the secret do not trigger a wipe. If a request is interrupted, verify the state before retrying.

## Join and test

Open **Multiplayer → Server Lists**, select **HinterLands Cloud** and tap **Connect**. The local bookmark does not require the original master server. Refresh checks `/health` over HTTPS for player count, capacity, password prompt and request time. The displayed ping is the second HTTPS request to the same world, allowing connection reuse after DNS and TLS setup (first measurement if the second fails). This is not an in-game WebSocket RTT or a guarantee of low network latency. Until the check succeeds the row has placeholder values (0/12, 0 ms, unlocked); the Worker still enforces its password. Turn off hide-empty/full/password filters if necessary. If the server is locked and the check fails, use direct join.

Alternatively, use **Multiplayer → Join**. Enter `cloud` or `thehinterlands.enclave-empire.workers.dev` (no scheme or path), leave the port at its default (cloud always uses 443), and enter the world password if configured. Use different character names. Do **not** choose Host. Try `/online` and `/helpworld`. If admission fails, check the health page, password, duplicate names, capacity, Android 6+ key support and Worker logs. The legacy game may show only a generic connection failure.

**There is one Cloud server.** Android and browser players share `cloud` (the existing vanilla `classic-0449` save). Old `cloud-old` addresses and `/play?world=legacy` links now join that same world. The previous `main` save remains stored but is inaccessible; its terrain and progress are not merged. Restart and wipe target only the live world.

Try mining, placing blocks, claiming land, granting editor access and approving a color by name as described below. Leave both devices, then rejoin and verify the changes. Claims, editors, tile changes, team owners and members live in Durable Object SQLite. Positions save on disconnect and periodically while moving. Requests are session-only. Active WebSockets keep the object running and can incur duration charges; check Workers limits and usage. No simulation runs while empty.

### Cloud inventories

Each **world + verified installation key + character name** has its own 100-slot inventory in the world’s SQLite database. Names ignore case and surrounding spaces. Your local character supplies your name, appearance and cosmetic counters. The Cloud login does not include offline equipment, inventory or money. Look for “World inventory loaded” in chat. Another installation using the same name cannot access your bag. Changing names selects a different bag; switching back restores the original. This is not a username/password account. Keep a verified backup. Claims, teams, beds and position are still per installation in each world.

- First join, including after upgrading from Cloud-3: the server issues wooden tools, a wooden sword, four torches and clothing. No existing phone inventory or money is imported. Existing world chests and buildings remain in that world. Single-player and LAN continue to use the phone save; the cloud gameplay character is not written back to it.
- **`/kill`** kills only your own character, even during spawn protection. The usual item drops and bed/world respawn apply.
- **Death:** The Worker saves the loss immediately, clears equipment and scatters each carried stack at the death location. Equipped items drop once, not once per slot. Gold in your wallet, chest contents and one wooden pickaxe, axe and hammer stay safe. Extra copies, weapons, armor and upgraded tools drop. Any living player can pick them up after 1.25 seconds. Recover them before five minutes pass or the last player disconnects.
- **Respawn:** Use the normal Respawn button. Your selected bed is the spawn while it exists, otherwise the world spawn is used. Reconnecting alive restores the logout position without turning it into a spawn. Disconnecting while dead saves the respawn point instead. Existing bags missing basic tools receive them on login or when space becomes available. One of each is reserved and cannot be traded, deleted, sold or thrown away. An equipped upgrade is not replaced on login.
- The Worker sends a private `Bag` before play starts. It saves accepted changes immediately, not on logout. The game predicts some actions and refreshes from the server’s reply. Pickups, drops, chest transfers, placement, crafting, purchases, sales, ammo, consumables, equipment, held item, slot order and gold use server records. Local item cheats, daily prizes and ad rewards do not grant cloud items. Merchant buybacks last only for the session.
- **Test:** Mine a stack, equip a tool and reconnect. Check the counts, held item and armor. Try a different character name, then switch back. Verify the phone’s original inventory is unchanged offline. A dropped stack is no longer in your bag; pick it up before leaving.

### Cloud gameplay and limits

- Walk through either horizontal edge and keep moving. The opposite side streams before you arrive. Vertical movement does not wrap. Mine grass once to expose dirt without a drop; mine the dirt again to remove it and get one pickup.
- The classic starting map includes two sandy shores with five cacti (tree type 6), streamed like other plants.
- Mine foreground/background blocks, cut trees, harvest fruit and replant. Felling a tree releases one log per trunk tile and individual fruit from the crown. The Worker alternates left/right launches and varies their speeds so a whole harvest cannot get the same throw. Drops have a 1.25-second pickup delay. Craft logs into boards; eat tree or cactus fruit to get seeds. Exposed surface dirt can regrow grass. Walk up to dropped items to pick them up, or drop a stack for another player. Loose items expire after five minutes or when the last player leaves. Store valuables in a chest.
- Basic chests have 40 slots. Open one on two devices, add and move stacks, close it, then reconnect and check the contents. A nonempty chest must be emptied before removal. On Cloud, owners and authorized editors use normal reach. In another player’s protected quad, visitors can open and transfer items only with the midpoint of their feet inside the chest’s 2×2 tile area. Standing beside it or across a wall is not enough. The server checks every transfer and update. This does not grant building or removal rights.
- The Worker sends enemies, livestock, insects, trout and the three built-in NPCs. Sheep, cows and chickens spawn at size 2 (70.4 × 70.4 pixels, 100 HP). Walking, jumping and knockback use the full rectangle at 20 ms steps. Healthy livestock pause to graze without removing grass. Trout keep spawn byte 2 but the APK constructor uses a 105.6 × 35.2 rectangle and 200 HP. Injured livestock leave sneak mode and run at up to 2.5 px per step, twice the walking cap. Cloud enemies, livestock and trout interpolate ordinary movement over 50 ms for rendering only; large corrections snap. Hit detection still uses the latest game coordinates. Try shearing, milking with a bottle, collecting eggs, and fighting bats and tars. Small/medium/large HP: bat or regular tar 20/100/200, mud tar 40/200/400, stone tar 60/300/600. Enemy size odds vary with depth, type with time and depth. It also handles equipment updates, private chat, projectiles, PvP messages, player status, doors, signs and bed spawns.
- World time starts at noon and pauses on last disconnect. Tree changes, placed objects, chest contents and bed assignments persist. Wild mobs and loose items are session state. Up to 12 players can connect per world, including pending connections. The 20 Hz network tick adds CPU, traffic and duration costs. Movement updates target nearby players and refresh on re-entry; the Worker reuses encoded terrain packets for up to 32 chunks and invalidates them on edits.

### Player combat and interaction

- Nonlethal hits launch enemies and livestock in the hit direction. The Worker uses 20 ms physics steps between network ticks (initial horizontal speed 42 grounded or 28 airborne, upward speed 7, in pixels per step). Enemy stun interrupts attacks for half a second; repeat hits refresh motion without extending that stun. Trout swim away instead.
- Regular, mud (brown) and stone tars stop in reach and enter attack state 8. The APK tests overlap again when the `enemy_attacked` animation event fires, about 1.03 seconds into the swing. A hit starts at 20 damage before defenses. Moving away can avoid it. Bats have a separate client-side contact timer. These are not PvP attacks.

- **None** is free-for-all (including two players with no color). **Neutral** cannot deal or receive PvP damage. Players on the same color cannot damage each other. Players on different colors can fight. Physical contact pushes are separate from attacks.
- The Worker routes hits only to the target and assigns the attacker from the connection. The target’s game checks its block list, shield, armor, potions and invincibility. HP and death updates go to the other players. A PvP kill is credited only to a recent attacker identified by the victim, not necessarily the last packet to arrive. Joining players receive the latest reported pose, stats, equipment, flight state and score. Scores are character-reported, not a server leaderboard.
- The original damage packet does not include a projectile ID. Beyond 256 px the Worker requires an unused recent shot with matching ammunition damage (wooden bolt, stone bolt or pistol bullet), not a simulated trajectory. Missed shots expire after 10 seconds or on disconnect. These checks are **not anti-cheat**; use a password and trusted players.

**Not a 1:1 port.** This is a Worker simulation using the game's packets, not the Android host engine. The starting map comes from the APK generator, not a copy of a specific phone save. The Worker populates the area on join rather than waiting for every spawn timer. Spawn placement, movement, AI, drops, growth and combat timing can still differ. NPCs walk, rest and return toward their home areas. Trade range uses their current positions. There is no full NPC schedule, fluid simulation or LAN save import. The client still controls player physics and hit reports. The server checks inventory costs, not every tool swing or movement. Use trusted players; quick successive actions can briefly show predicted counts until the server replies. Android rendering, pickup credit, trading and combat need on-device testing before using a valued save.

## Development

`worker/catalog.js` is the 214-entry 0.449 item table used for server recipes, item categories and prices. The JVM suite decodes `items.bin` from the pinned APK with the original Kryo classes and checks the catalog byte for byte. To regenerate with the fixture JAR, use `python mod/tests/catalog.py /path/to/fixture.jar`. The suite also exercises the patched player’s bag restore and equipment commands with stub rendering and transport.

`worker/vanilla.js` is one compressed 704×704 map, not a Java dependency at runtime. With the JVM test prerequisites below and `APKTOOL` set, run `python mod/generate_world.py` from the repository root to reproduce it. The script runs 0.449’s `BiomeCreator` and `Region.Noise` from the pinned input with lightweight asset and rendering stubs. It uses world name `main` and fixes three unseeded Java Random constructors to 449, 450 and 451. It exports the x-major background and foreground bytes, original spawn and 65 trees. The generator supplies the caves, mountains, ocean, lava tunnel and ore veins. Version 108 preserves all five ore types at the exact positions produced by `AddInOres`, which checks depth using a region index rather than the final tile row. This removes the earlier custom deep-diamond relocation: seven veins (126 blocks) return to their original positions in untouched terrain. Diamonds can occur as high as row 553 of 704 (counting from 0 at the bottom). Saved tile edits still override generated terrain, and the retired save remains separate. Do not replace this base with a different map under existing edits; use a separate object name for a different seed.

`npm run dev` runs a local Worker (separate local storage; the shipped APK targets the production domain). `npm test` uses Miniflare/workerd for real WebSocket pairs, password enforcement, up to twelve simultaneous signed sessions, replay rejection, public and private chat, team approvals, PvP targeting and death attribution, respawns, editing, item handoffs, harvesting, mob hits and shared fixtures; separate tests check claim boundaries and restore the world, trees and chest contents from SQLite. The expected rejected replay produces a warning. Cloud frames are a whitelisted packet name, newline and JSON payload; `Ready` carries a numeric connection ID. See `mod/cloud.py` and `worker/world.js` for supported directions. The game uses its bundled OkHttp and LibGDX JSON, not Kryo over WebSockets.

## Test signing and LAN compatibility

`Hinterlands.apk` is signed with a local test certificate, not the original developer's key. **Back up saves before uninstalling anything.** Android won't install it over a differently signed copy. Use a spare device or emulator for testing. For updates, build and sign with your own consistent key from the start. The test key is not in the repository.

## LAN / phone-hosted games

Use **Hinterlands.apk on the host and every player** (Android 6.0+). This changes the in-app host, not independent servers. APK signing certificates are separate from player keys.

**Upgrade:** Back up first. V1's random IDs cannot prove ownership. V2 uses a separate host preference namespace. Old records are not imported or enforced; reclaim land and re-form teams with trusted players before reopening an existing world.

## Login

On first login the app generates a dedicated P-256 key pair in Android Keystore. Each host connection issues a 32-byte random challenge, valid once for 60 seconds. The client signs the protocol label, challenge and character name using SHA256withECDSA. The host verifies the signature and uses the SHA-256 fingerprint of the supplied public key as `device_hashkey`, ignoring the client's claimed ID. Raw initial profiles are rejected. Server discovery stays public.

The original private key stays in Android Keystore. Back up authorizes a separate P-256 signing key using a domain-separated signature. After restoration both LAN and Cloud verify this grant, then verify the fresh login proof using the recovery key and retain the original public-key fingerprint. Subsequent backups preserve the same grant without a chain of delegations. The archive encrypts and authenticates each ordered record with AES-GCM and a password-derived key (PBKDF2-HMAC-SHA1, 1,300,000 iterations, random 32-byte salt). The restored login is encrypted under a new Android Keystore AES key in the app’s no-backup directory. Characters on the same install share one identity. Changing a character name does not transfer ownership. This authenticates login, **not** the host or all subsequent packets. The LAN transport does not encrypt traffic. Cloud uses TLS. Use trusted private games.

## Claims and teams

- Claims use the original one-quad limit. Claim, release and editor changes save on the host. A claim stays personal until released. Team membership does not grant edit rights. On LAN, worlds are keyed by name and seed; use different names for different worlds. Deleting a world clears its records.
- Select a color in Social. The first player owns that color permanently in that world; there is no transfer or disband command. None and Neutral are open. A member can switch to either to leave.
- Selecting an occupied color sends a request if the owner is online. In public chat the owner enters `/accept Blue Fox` or `/deny Blue Fox`, replacing `Blue Fox` with the full character name shown. Names are matched case-insensitively, including spaces. If two online players match, neither is selected. Only the verified owner can decide a pending request. Requests are not saved; retry after disconnecting. Approved membership is saved.

## Build

The unmodified 0.449 APK is preserved byte-for-byte as `mod/input/original.bin` for the patcher and tests only. Do not install it.

Use Python 3.11+, Java (JDK 8 javac or set `ECJ` to an Eclipse compiler jar supporting Java 6 output), Android SDK platform 23, `dx.jar` from SDK build tools, Apktool **2.4.1** (the patch matches this disassembly), and Android SDK `apksigner`. Run from the repository root. Keep your keystore outside the repo.

```sh
export APKTOOL=/path/to/apktool_2.4.1.jar
export ANDROID_JAR="$ANDROID_HOME/platforms/android-23/android.jar"
export DX_JAR="$ANDROID_HOME/build-tools/28.0.3/lib/dx.jar"
SIDE_BY_SIDE=1 python mod/build.py "$APKTOOL" /tmp/territories-unsigned.apk
apksigner sign --ks /path/to/your.jks --out /tmp/territories.apk /tmp/territories-unsigned.apk
apksigner verify --verbose /tmp/territories.apk
```

## Tests

With the compiler and `ANDROID_JAR` above, Node 22.22+, `JAVA_HOME` set, JPype1 installed, and the [Enjarify](https://github.com/Storyyeller/enjarify) checkout on `PYTHONPATH`, run `sh mod/tests/test.sh`. This runs the patched team and persistence methods translated to JVM bytecode with bundled Kryo and stubs for the game loop, Android preferences and transport. Tests use real JVM signing keys to check fresh challenges, replay and expiry rejection, identity binding after renames, and claim recovery after Kryo serialization. The fixture also sends a signed login encoded by the bundled LibGDX serializer through `worker/world.js` and decodes the resulting map and ownership frames. The two-client combat test runs the extracted `ClientNetworkHelper` and `PlayerNew` damage, shield and revival routines through the Worker using the actual packet constructors and codec. It supplies a fixed armor value in place of the inventory lookup, captures outgoing packets instead of opening Android sockets and stops score updates before the UI refresh. The tar test feeds a Worker attack update to the original animation-selection branch, manually fires the event from `tar.json`, and runs the APK hitbox, damage and death code. The tests do not simulate real-time animation playback, Android Keystore, OkHttp on Android, projectile flight, rendering or the UI.

Backup tests cover encrypted multi-block file round trips, malformed backups, wrong passwords, interrupted restore rollback, restored LAN and Worker logins, and SQLite inventory and claim continuity. Android Keystore, document providers, launcher and actual uninstall/reinstall still require device testing.

Device checks still needed: host a new world, claim as a guest, grant one editor, reconnect with a new connection number, then restart the host. Verify the owner and editor can build but a third player cannot. Release the final claim and restart again. Try denying and then approving a color request and verify the dropdown and membership after reconnect.
