# The HinterLands 0.449

**[Download Hinterlands.apk](./Hinterlands.apk?raw=true)** — the only APK to install for both Cloudflare multiplayer and LAN. Future updates replace this file.

**Cloud-2 update:** Install this APK over the previous test build on each phone, and deploy the matching Worker. Back up your saves first. **Do not uninstall or clear app data** if you want to retain your device key. The old Cloud client cannot display the new entities. The original game and LAN-only Territories v2 cannot join the cloud world.

## Deploy the server

The project root contains the complete Worker project; there is no phone host, VM, Pages site, external database or Android build step on Cloudflare. Deploying replaces the current `thehinterlands` Worker. Save any existing manual code first.

1. For a private world, set a **Worker runtime secret** named `WORLD_PASSWORD` before exposing the route (Settings → Variables and Secrets). Choose up to 32 printable ASCII characters without leading/trailing spaces. Without this secret anyone can enter, claim land or take vacant team colors. Use trusted players only.
2. For Git builds, get `worker/`, `wrangler.jsonc`, `package.json` and `package-lock.json` onto the configured production branch (`main`). An Arena working branch alone does not update production. In Workers Builds select repository root `/`, Node 22.22 or newer, build `npm run build`, deploy `npm run deploy`. The build is only a dry run. The deploy token must have permission to deploy Workers and the Durable Object migration. Alternatively, from a local checkout logged into the correct Cloudflare account, use `npm ci`, `npm test`, `npm run build`, `npx wrangler login` and `npm run deploy`.
3. Check the deployment log for **WORLDS → HinterlandsWorld**, a SQLite-backed Durable Object created by the v1 migration. Do not delete the namespace or reset the migration when updating. Check Settings → Domains & Routes and enable `thehinterlands.enclave-empire.workers.dev` if still disabled (`workers_dev` is true in the config).
4. Visit https://thehinterlands.enclave-empire.workers.dev/health and check `protocol: cloud-2`, `capacity: 8` and `passwordRequired`. The public health endpoint has no player keys or passwords. The game uses `wss://thehinterlands.enclave-empire.workers.dev/play`, not HTTP polling or a raw TCP port.

## Join and test

On each updated device select **Multiplayer → Join** using the direct address input. Enter `cloud` or `thehinterlands.enclave-empire.workers.dev` (no scheme or path), leave the port at its default (cloud always uses 443), and enter the world password if configured. Use different character names. Do **not** choose Host. Try `/online` and `/helpworld`. If admission fails, check the health page, password, duplicate names, capacity, Android 6+ key support and Worker logs. The legacy game may show only a generic connection failure.

There is one new shared `main` world, independent of LAN saves. Try mining, placing blocks, claiming land, granting editor access and approving a color by name as described below. Leave both devices, then rejoin and verify the changes. Claims, editors, tile changes, team owners and members live in Durable Object SQLite. Positions save on disconnect and periodically while moving. Requests are session-only. Active WebSockets keep the object running and can incur duration charges; check Workers limits and usage. No simulation runs while empty.

### Cloud gameplay and limits

- Mine foreground/background blocks, cut trees, harvest fruit and replant. Exposed surface dirt can regrow grass. Walk up to dropped items to pick them up, or drop a stack for another player. Loose items expire after five minutes or when the last player leaves. Store valuables in a chest.
- Basic chests have 40 slots. Open one on two devices, add and move stacks, close it, then reconnect and check the contents. A nonempty chest must be emptied before removal. Claims also protect trees, fixtures and chest access. Team membership alone does not grant access.
- The Worker sends enemies, livestock, insects, pond fish and the three built-in NPCs. Try shearing a sheep, fighting a tar and picking up its loot. It also handles equipment updates, private chat, projectiles, PvP messages, player status, doors, signs and bed spawns.
- The update adds SQLite tables in the existing Durable Object; **do not reset the world**. Existing explicit tile edits remain, but the procedurally generated base changes in places (ponds and vegetation). Tree changes, placed objects, chest contents and bed assignments persist. Wild mobs and loose items are session state. The 10 Hz active simulation adds CPU, traffic and duration costs.

**Not a 1:1 port.** This is a Worker simulation using the game's packets, not the Android host engine. Terrain generation, movement, spawn rates, AI, drops, growth and combat timing differ. NPCs have fixed positions; there is no full NPC schedule, fluid simulation, LAN save import or server-authoritative inventory. The client still controls player physics, inventory and hit reports. Use trusted players; simultaneous inventory changes may disagree. Android rendering, pickup credit, trading and combat need on-device testing before using a valued save.

## Development

`npm run dev` runs a local Worker (separate local storage; the shipped APK targets the production domain). `npm test` uses Miniflare/workerd for real WebSocket pairs, password enforcement, two signed sessions, replay rejection, chat, team approvals, editing, pickups, harvesting, mob hits and chest sharing; separate tests check claim boundaries and restore the world, trees and chest contents from SQLite. The expected rejected replay produces a warning. Cloud frames are a whitelisted packet name, newline and JSON payload; `Ready` carries a numeric connection ID. See `mod/cloud.py` and `worker/world.js` for supported directions. The game uses its bundled OkHttp and LibGDX JSON, not Kryo over WebSockets.

## Test signing and LAN compatibility

`Hinterlands.apk` is signed with a local test certificate, not the original developer's key. **Back up saves before uninstalling anything.** Android won't install it over a differently signed copy. Use a spare device or emulator for testing. For updates, build and sign with your own consistent key from the start. The test key is not in the repository.

## LAN / phone-hosted games

Use **Hinterlands.apk on the host and every player** (Android 6.0+). This changes the in-app host, not independent servers. The test build uses the same APK signing certificate as Territories v1. That certificate is separate from the player keys.

**Upgrade:** Back up first. V1's random IDs cannot prove ownership. V2 uses a separate host preference namespace. Old records are not imported or enforced; reclaim land and re-form teams with trusted players before reopening an existing world.

## Login

On first login the app generates a dedicated P-256 key pair in Android Keystore. Each host connection issues a 32-byte random challenge, valid once for 60 seconds. The client signs the protocol label, challenge and character name using SHA256withECDSA. The host verifies the signature and uses the SHA-256 fingerprint of the supplied public key as `device_hashkey`, ignoring the client's claimed ID. Raw initial profiles are rejected. Server discovery stays public.

The private key stays on the device. Characters on the same install share one identity. Changing a character name does not transfer ownership. Uninstalling, clearing app data or losing the device can permanently lose access; no key recovery is implemented. This authenticates login, **not** the host or all subsequent packets. The LAN transport does not encrypt traffic. Cloud uses TLS. Use trusted private games.

## Claims and teams

- Claims use the original one-quad limit. Claim, release and editor changes save on the host. A claim stays personal until released. Team membership does not grant edit rights. On LAN, worlds are keyed by name and seed; use different names for different worlds. Deleting a world clears its records.
- Select a color in Social. The first player owns that color permanently in that world; there is no transfer or disband command. None and Neutral are open. A member can switch to either to leave.
- Selecting an occupied color sends a request if the owner is online. In public chat the owner enters `/accept Blue Fox` or `/deny Blue Fox`, replacing `Blue Fox` with the full character name shown. Names are matched case-insensitively, including spaces. If two online players match, neither is selected. Only the verified owner can decide a pending request. Requests are not saved; retry after disconnecting. Approved membership is saved.

## Build

The unmodified 0.449 APK is preserved byte-for-byte as `mod/input/original.bin` for the patcher and tests only. Do not install it.

Use Python 3.11+, Java, Apktool **2.4.1** (the patch matches this disassembly), and Android SDK `apksigner`. Run from the repository root. Keep your keystore outside the repo.

```sh
export APKTOOL=/path/to/apktool_2.4.1.jar
python mod/build.py "$APKTOOL" /tmp/territories-unsigned.apk
apksigner sign --ks /path/to/your.jks --out /tmp/territories.apk /tmp/territories-unsigned.apk
apksigner verify --verbose /tmp/territories.apk
```

## Tests

With Node 22.22+, `JAVA_HOME` set, JPype1 installed, and the [Enjarify](https://github.com/Storyyeller/enjarify) checkout on `PYTHONPATH`, run `sh mod/tests/test.sh`. This runs the patched team and persistence methods translated to JVM bytecode with bundled Kryo and stubs for the game loop, Android preferences and transport. Tests use real JVM signing keys to check fresh challenges, replay and expiry rejection, identity binding after renames, and claim recovery after Kryo serialization. The fixture also sends a signed login encoded by the bundled LibGDX serializer through `worker/world.js` and decodes the resulting map and ownership frames. It does not exercise Android Keystore, OkHttp on Android, rendering or the UI.

Device checks still needed: host a new world, claim as a guest, grant one editor, reconnect with a new connection number, then restart the host. Verify the owner and editor can build but a third player cannot. Release the final claim and restart again. Try denying and then approving a color request and verify the dropdown and membership after reconnect.
