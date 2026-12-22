import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { Miniflare } from 'miniflare';
import { frame } from './world.js';
import { spawn as legacySpawn } from './legacy.js';
import { spawn, TILE, AIR, PIXELS, Terrain } from './terrain.js';

const endpoint = 'https://example.test/play';
const bytes = (buffer) => Array.from(new Int8Array(buffer));
const pair = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
function response(key, name, nonce) {
  const payload = Buffer.concat([
    Buffer.from('Hinterlands:player-login:v2:'),
    Buffer.from(nonce),
    Buffer.from(name),
  ]);
  return {
    profile: {
      name,
      colors_customization: Array(7).fill(123),
      id: 99,
      team: 6,
      device_hashkey: 'ignored',
    },
    publicKey: bytes(key.publicKey.export({ type: 'spki', format: 'der' })),
    proof: bytes(sign('sha256', payload, key.privateKey)),
  };
}

async function open(mf, url = endpoint) {
  const res = await mf.dispatchFetch(url, {
    headers: {
      Upgrade: 'websocket',
      'X-World-Password': 'private',
      'X-Hinterlands-Entities': '2',
      'X-Hinterlands-Protocol': '3',
    },
  });
  assert.equal(res.status, 101);
  const socket = res.webSocket,
    messages = [];
  socket.addEventListener('message', ({ data }) => {
    const [kind, json] = data.split('\n');
    messages.push([kind, JSON.parse(json)]);
  });
  socket.accept();
  function send(kind, data) {
    socket.send(frame(kind, data));
  }
  async function wait(kind, match = () => true) {
    for (let i = 0; i < 200; i++) {
      const index = messages.findIndex(([k, d]) => k === kind && match(d));
      if (index >= 0) return messages.splice(index, 1)[0][1];
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail(
      `No ${kind}. Received ${[...new Set(messages.map(([k]) => k))]}`,
    );
  }
  const id = await wait('Ready');
  send('Login', {});
  const { nonce } = await wait('Login');
  return { socket, id, nonce, wait, send, messages };
}
async function login(mf, key, name, url) {
  const session = await open(mf, url);
  session.packet = response(key, name, session.nonce);
  session.send('Login', session.packet);
  await session.wait('Finished');
  return session;
}
function runtime() {
  return new Miniflare({
    modules: true,
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    scriptPath: 'worker/index.js',
    compatibilityDate: '2026-03-01',
    compatibilityFlags: ['nodejs_compat'],
    durableObjects: {
      WORLDS: { className: 'HinterlandsWorld', useSQLite: true },
    },
    bindings: { WORLD_PASSWORD: 'private' },
  });
}

test('workerd: two signed clients, world sync, authority, replay and reconnect', async (t) => {
  const mf = runtime();
  t.after(() => mf.dispose());
  const health = await mf.dispatchFetch('https://example.test/health');
  const info = await health.json();
  assert.equal(info.online, 0);
  assert.equal(info.protocol, 'cloud-3');
  assert.equal(
    (await mf.dispatchFetch(endpoint, { headers: { Upgrade: 'websocket' } }))
      .status,
    403,
  );
  const key = pair(),
    a = await login(mf, key, 'Alpha'),
    b = await login(mf, pair(), 'Blue Fox');
  assert.deepEqual(await a.wait('PlayerPosInitial'), spawn);
  assert.equal((await b.wait('PlayerInitial')).id, a.id);
  const guest = await a.wait('PlayerInitial');
  assert.equal(guest.name, 'Blue Fox');
  a.send('NetText2', { text: 'Hello', id: b.id });
  assert.equal(
    (await b.wait('NetText2', (msg) => msg.text === 'Hello')).id,
    a.id,
  );
  const claim = { x_pos: 6, y_pos: 13 };
  const feet = { x: 270 * TILE + 16, y: 578 * TILE };
  for (const peer of [a, b]) peer.send('PlayerUpdateUDP', feet);
  await a.wait('PlayerUpdateUDP');
  await b.wait('PlayerUpdateUDP');
  a.send('QuadOwnClaim', claim);
  const record = await b.wait('OwnedQuadNetwork');
  assert.equal(record.owner_name, 'Alpha');
  assert.notEqual(record.owner_device_hashkey, 'ignored');
  b.send('QuadOwnRelease', claim);
  await b.wait('NetText2', (p) => p.text.includes('Only the owner'));
  const tile = { x: feet.x, y: feet.y - 16, type: AIR };
  b.send('TileSetTypeFG', tile);
  await b.wait('TileSetTypeFG', (p) => p.type === -126);
  a.send('TileSetTypeFG', tile);
  await a.wait('TileSetTypeFG', (d) => d.type === -126);
  a.send('TileSetTypeFG', { ...tile, type: -127 });
  await b.wait('TileSetTypeFG', (d) => d.type === -127);
  assert.ok(!a.messages.some(([k]) => k === 'CollectableSpawn'));
  a.send('TileSetTypeFG', tile);
  assert.deepEqual(
    await b.wait('TileSetTypeFG', (p) => p.type === AIR && p.y === tile.y),
    tile,
  );
  const mined = await a.wait('CollectableSpawn');
  assert.equal(mined.item_type, -32767);
  const pickup = await a.wait(
    'CollectableCollected',
    (msg) => msg.collectable_id === mined.collectable_id,
  );
  assert.equal(pickup.player_id, a.id);
  a.send('QuadOwnChangeAccess', {
    ...claim,
    device_hashkey_user: guest.device_hashkey,
    request_type: 0,
  });
  await b.wait('OwnedQuadNetwork', (q) =>
    q.editors_device_hashkey.includes(guest.device_hashkey),
  );
  b.send('TileSetTypeFG', { ...tile, type: -127 });
  await a.wait('TileSetTypeFG', (d) => d.type === -127);
  b.send('TileSetTypeFG', tile);
  await a.wait('TileSetTypeFG', (d) => d.type === AIR);
  a.send('PlayerTeamChange', { new_team: 4 });
  await a.wait('PlayerTeamChange', (e) => e.new_team === 4);
  b.send('PlayerTeamChange', { new_team: 4 });
  await a.wait('NetText2', (e) => e.text.includes('/accept Blue Fox'));
  a.send('NetText2', { text: '/accept blue fox' });
  await b.wait('PlayerTeamChange', (e) => e.new_team === 4 && e.id === b.id);
  b.send('PlayerUpdateUDP', { id_player: 99, ...spawn, dir: 1 });
  assert.equal((await a.wait('PlayerUpdateUDP')).id_player, b.id);
  a.socket.close(1000, 'test');
  await b.wait('PlayerDisconnect');
  const replay = await open(mf);
  const closed = new Promise((resolve) =>
    replay.socket.addEventListener('close', resolve),
  );
  replay.send('Login', a.packet);
  assert.equal((await closed).code, 4002);
  const again = await login(mf, key, 'Renamed');
  assert.equal(
    (await again.wait('OwnedQuadNetwork')).owner_device_hashkey,
    record.owner_device_hashkey,
  );
  assert.equal((await again.wait('PlayerTeamChange')).new_team, 4);
  assert.ok(
    !again.messages.some(
      ([type, q]) =>
        type === 'QuadWithRects' &&
        q.is_fg &&
        q.rectangles.some(
          (r) =>
            r.x <= tile.x &&
            r.y <= tile.y &&
            r.x + r.width > tile.x &&
            r.y + r.height > tile.y,
        ),
    ),
  );
  again.send('QuadOwnRelease', claim);
  await b.wait('OwnedQuadNetwork', (e) => e.owner_info === 0);
  b.socket.close();
  again.socket.close();
});

test('cold world rebuilds edited terrain, claims, team and position from SQLite', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const { World } = await import('./world.js');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec: (query, ...args) => db.prepare(query).all(...args) };
  const spawn = legacySpawn;
  let world = new World(sql, true);
  const key = pair(),
    out = [];
  function connect() {
    const p = world.connect({ send: (message) => out.push(message) });
    world.receive(p, frame('Login', {}));
    world.receive(p, frame('Login', response(key, 'Rejoin', p.nonce)));
    return p;
  }
  const p = connect();
  world.receive(p, frame('PlayerTeamChange', { new_team: 2 }));
  world.receive(p, frame('QuadOwnClaim', { x_pos: 8, y_pos: 7 }));
  world.receive(
    p,
    frame('TileSetTypeFG', { x: spawn.x + 16, y: 351 * TILE + 16, type: -127 }),
  );
  world.receive(
    p,
    frame('TileSetTypeFG', { x: spawn.x + 16, y: 351 * TILE + 16, type: AIR }),
  );
  world.receive(
    p,
    frame('PlayerUpdateUDP', { x: spawn.x + 64, y: spawn.y, dir: 1 }),
  );
  world.receive(p, frame('TreeRemove', { x_tile: 357, y_tile: 352 }));
  world.receive(p, frame('TreeAdd', { x_tile: 357, y_tile: 352, type: 1 }));
  world.receive(p, frame('TreeRemove', { x_tile: 343, y_tile: 352 }));
  world.receive(
    p,
    frame('ItemPlaceInWorld', { ...spawn, type: -32708, dir: false }),
  );
  world.receive(p, frame('ChestRequestItems', { chest_id: 1 }));
  world.receive(
    p,
    frame('ChestAddItem', {
      chest_id: 1,
      chest_pos: 0,
      item_num: -32766,
      item_count: 7,
    }),
  );
  world.leave(p);
  out.length = 0;
  world = new World(sql, true);
  const back = connect();
  world.receive(back, frame('ChestRequestItems', { chest_id: 1 }));
  const received = (kind) =>
    out
      .filter((msg) => msg.startsWith(kind + '\n'))
      .map((raw) => JSON.parse(raw.split('\n')[1]));
  assert.equal(received('ChestSendItems')[0].item_count[0], 7);
  assert.equal(received('ItemPlaceInWorld')[0].type, -32708);
  assert.equal(
    received('TreeNetwork').find((t) => t.x_tile === 357).height_tiles,
    2,
  );
  assert.ok(!received('TreeNetwork').some((t) => t.x_tile === 343));
  world.tick(Date.now() + 61000);
  assert.ok(
    received('TreeUpdate').some(
      (t) => t.x_tile === 357 && t.height_tiles === 3,
    ),
  );
  assert.equal(back.profile.team, 2);
  assert.equal(back.leader, 2);
  assert.equal(back.profile.x, spawn.x + 64);
  assert.equal(world.claimAt(8, 7).owner, back.key);
  assert.equal(world.terrain.get(352, 351, true), AIR);
  assert.equal(world.terrain.get(353, 351, true), -126);
  assert.ok(out.some((msg) => msg.startsWith('OwnedQuadNetwork\n')));
});

test('workerd: shared plants, drops, mob hits, equipment and chest operations', async (t) => {
  const mf = runtime();
  t.after(() => mf.dispose());
  const a = await login(mf, pair(), 'A'),
    b = await login(mf, pair(), 'B');
  const tree = await a.wait(
    'TreeNetwork',
    (t) => t.type === 6 && t.x_tile === 281,
  );
  assert.ok(tree.height_tiles >= 4);
  const pos = { x_tile: tree.x_tile, y_tile: tree.y_tile };
  a.send('TreeHarvest', pos);
  await b.wait('TreeUpdate', (m) => m.fruit_num === 0);
  a.send('TreeRemove', pos);
  assert.deepEqual(await b.wait('TreeRemove'), pos);
  await b.wait('CollectableSpawn', (m) => m.item_type === -32768 + 114);
  b.send('TreeAdd', { ...pos, type: 2 });
  await a.wait(
    'TreeNetwork',
    (m) => m.x_tile === pos.x_tile && m.height_tiles === 2,
  );
  const sheep = await b.wait('LiveStockSpawned', (m) => m.type === -128);
  assert.equal(sheep.size, 2);
  b.send('MobDamage', { id: sheep.id, type: 1, damage: -1 });
  await a.wait('LiveStockUpdateTCP', (m) => m.sheared);
  const enemy = await a.wait('EnemySpawned');
  await a.wait('EnemyUpdateUDP', (m) => m.id_entity === enemy.id);
  a.send('PlayerUpdateUDP', { x: spawn.x + 250, y: spawn.y, dir: 1 });
  a.send('MobDamage', { type: 0, id: enemy.id, damage: 600 });
  await b.wait('EnemyRemoved', (m) => m.enemy_id === enemy.id);
  b.send('CollectableSpawn', {
    x: 9024,
    y: 18912,
    item_type: -32767,
    count: 3,
    vel_init: 100,
    collectable_id: 99,
  });
  const thrown = await a.wait(
    'CollectableSpawn',
    (m) => m.count === 3 && m.item_type === -32767,
  );
  assert.notEqual(thrown.collectable_id, 99);
  b.send('ItemHeldChanged', {
    item_held: -32744,
    armor_pos: 11,
    player_id: 15,
  });
  assert.equal((await a.wait('ItemHeldChanged')).player_id, b.id);
  b.send('ItemPlaceInWorld', {
    x: 9024,
    y: 18912,
    type: -32708,
    id: 999,
    dir: false,
  });
  const { id } = await a.wait('ItemPlaceInWorld');
  assert.notEqual(id, 999);
  const chest = { chest_id: id };
  for (const peer of [a, b]) {
    peer.send('ChestRequestItems', chest);
    assert.equal((await peer.wait('ChestSendItems')).item_nums.length, 40);
  }
  b.send('ChestAddItem', {
    ...chest,
    item_num: -32767,
    item_count: 11,
    chest_pos: 0,
  });
  await a.wait('ChestAddItem');
  a.send('ChestRemoveItemCount', { ...chest, item_num: -32767, item_count: 4 });
  await b.wait('ChestRemoveItemCount');
  a.send('WorldItemRemove', { id });
  await a.wait('NetText2', (p) => p.text.includes('Empty'));
  a.send('ChestRequestItems', chest);
  assert.equal((await a.wait('ChestSendItems')).item_count[0], 7);
  a.send('ChestRemoveAll', chest);
  await b.wait('ChestRemoveAll');
  a.send('WorldItemRemove', { id });
  await b.wait('WorldItemRemove');
  a.socket.close();
  b.socket.close();
});

test('claim boundary protects trees and storage; grass grows and pickups resolve once', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const { World } = await import('./world.js');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const spawn = legacySpawn;
  const w = new World(
    { exec: (q, ...args) => db.prepare(q).all(...args) },
    true,
  );
  function connect(name) {
    const received = [];
    const p = w.connect({ send: (msg) => received.push(msg) });
    const send = (kind, d) => w.receive(p, frame(kind, d));
    send('Login', {});
    send('Login', response(pair(), name, p.nonce));
    return {
      send,
      received,
      packets: (type) =>
        received
          .filter((m) => m.startsWith(type + '\n'))
          .map((m) => JSON.parse(m.split('\n')[1])),
    };
  }
  const owner = connect('Owner'),
    guest = connect('Visitor');
  owner.send('QuadOwnClaim', { x_pos: 8, y_pos: 8 });
  const tree = { x_tile: 357, y_tile: 352 };
  guest.send('TreeRemove', tree);
  guest.send('TileSetTypeFG', {
    x: 357 * TILE + 16,
    y: 351 * TILE + 16,
    type: AIR,
  });
  assert.ok(w.plants.at(357, 352));
  assert.equal(w.terrain.get(357, 351, true), -126);
  owner.send('ItemPlaceInWorld', { ...spawn, type: -32708 });
  const id = owner.packets('ItemPlaceInWorld')[0].id;
  guest.send('ChestRequestItems', { chest_id: id });
  guest.send('WorldItemRemove', { id });
  assert.equal(guest.packets('ChestSendItems').length, 0);
  assert.equal(owner.packets('WorldItemRemove').length, 0);
  const pos = { x: 353 * TILE + 16, y: 352 * TILE + 16 };
  owner.send('TileSetTypeFG', { ...pos, type: -127 });
  w.tick(Date.now() + 61000);
  assert.equal(w.terrain.get(353, 352, true), -126);
  owner.send('TileSetTypeFG', { ...pos, type: -127 });
  owner.send('TileSetTypeFG', { ...pos, type: AIR });
  w.tick(Date.now() + 62000);
  w.tick(Date.now() + 63000);
  assert.equal(owner.packets('CollectableCollected').length, 1);
  assert.equal(guest.packets('CollectableCollected').length, 1);
  assert.equal(owner.packets('InventoryAdd').length, 0);
});

test('chest moves compress slots, merge stacks and reject invalid requests', async () => {
  const { changeSlots, item, NOTHING } = await import('./objects.js');
  let slots = changeSlots([], 'ChestRemoveAll', {});
  const add = (pos, n, count) =>
    changeSlots(slots, 'ChestAddItem', {
      chest_pos: pos,
      item_num: item(n),
      item_count: count,
    });
  assert.equal(add(-1, 1, 1), null);
  assert.equal(add(40, 1, 1), null);
  assert.equal(add(0, 1, 1000), null);
  add(0, 1, 4);
  add(0, 2, 5);
  add(0, 1, 2);
  assert.deepEqual(slots.slice(0, 2), [
    [item(2), 5],
    [item(1), 6],
  ]);
  slots = changeSlots(slots, 'ChestMoveItem', { src_pos: 1, dest_pos: 0 });
  assert.deepEqual(slots.slice(0, 2), [
    [item(1), 6],
    [item(2), 5],
  ]);
  slots = changeSlots(slots, 'ChestRemoveItem', { chest_pos: 0 });
  assert.deepEqual(slots.slice(0, 2), [
    [item(2), 5],
    [NOTHING, 1],
  ]);
});

test('classic and cloud-old use different saves even for the same installation', async (t) => {
  const mf = runtime();
  t.after(() => mf.dispose());
  const key = pair(),
    old = await login(mf, key, 'Miner', endpoint + '?world=legacy');
  assert.deepEqual(await old.wait('PlayerPosInitial'), legacySpawn);
  old.send('QuadOwnClaim', { x_pos: 6, y_pos: 13 });
  await old.wait('OwnedQuadNetwork');
  const fresh = await login(mf, key, 'Miner');
  assert.deepEqual(await fresh.wait('PlayerPosInitial'), spawn);
  assert.ok(!fresh.messages.some(([k]) => k === 'OwnedQuadNetwork'));
  old.socket.close();
  fresh.socket.close();
});

test('all 0.449 layers survive chunking and rectangle compression', () => {
  const terrain = new Terrain({ exec: () => [] });
  const counts = new Map();
  for (let i = 0; i < 256; i++)
    for (const fg of [false, true]) {
      const rebuilt = new Int8Array(44 * 44).fill(AIR);
      for (const r of terrain.rectangles(i, fg)) {
        const startX = r.x / TILE - (i % 16) * 44,
          startY = r.y / TILE - (i >> 4) * 44;
        for (let y = startY; y < startY + r.height / TILE; y++)
          rebuilt.fill(
            r.material_type,
            y * 44 + startX,
            y * 44 + startX + r.width / TILE,
          );
      }
      assert.deepEqual(
        rebuilt,
        terrain.chunk(i).filter((_, j) => j % 2 === Number(fg)),
      );
      if (fg)
        for (const material of rebuilt)
          counts.set(material, (counts.get(material) || 0) + 1);
    }
  assert.deepEqual(
    [-120, -119, -118, -117, -116, -100, -99].map((k) => counts.get(k)),
    [1020, 1261, 140, 161, 205, 10017, 10102],
  );
  assert.equal(terrain.get(352, 570, true), -100);
  assert.equal(terrain.surface(554), 631);
  assert.equal(terrain.trees.length, 65);
  for (const [x, y] of terrain.trees)
    assert.equal(terrain.get(x, y, true), AIR);
});

async function localGame(t) {
  const { DatabaseSync } = await import('node:sqlite');
  const { World } = await import('./world.js');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec: (q, ...args) => db.prepare(q).all(...args) };
  const world = new World(sql),
    out = [];
  const p = world.connect({ send: (msg) => out.push(msg) });
  const send = (kind, data) => world.receive(p, frame(kind, data));
  send('Login', {});
  send('Login', response(pair(), 'Miner', p.nonce));
  return { world, p, send, out, reload: () => new World(sql) };
}

test('seam preloads both edges, wraps movement, edits, claims and pickups but not vertical jumps', async (t) => {
  const { world, p, send, out } = await localGame(t);
  const y = 556 * TILE;
  Object.assign(p.profile, { x: 5, y });
  world.stream(p);
  for (const col of [15, 0, 1]) assert.ok(p.loaded.has(col + 12 * 16));
  assert.equal(world.canUse(p, PIXELS - 16, y), true);
  world.sql.exec("INSERT INTO claims VALUES(15,12,'other','Other','[]')");
  assert.equal(world.canUse(p, -16, y), false);
  world.sql.exec('DELETE FROM claims');
  send('TileSetTypeFG', { x: -16, y: y + TILE, type: -127 });
  assert.equal(world.terrain.get(703, 557, true), -127);
  send('PlayerUpdateUDP', { x: PIXELS - 6, y });
  assert.equal(p.profile.x, PIXELS - 6);
  assert.ok(p.loaded.has(14 + 12 * 16));
  send('PlayerUpdateUDP', { x: PIXELS + 2, y });
  assert.equal(p.profile.x, 2);
  send('PlayerUpdateUDP', { x: -4, y });
  assert.equal(p.profile.x, PIXELS - 4);
  send('PlayerUpdateUDP', { x: 4, y });
  assert.equal(p.profile.x, 4);
  send('PlayerUpdateUDP', { x: PIXELS / 2, y });
  assert.equal(p.profile.x, 4);
  send('PlayerUpdateUDP', { x: 5, y: -1 });
  assert.equal(p.profile.y, y);
  world.life.drop(PIXELS - 12, y, -32767);
  world.tick(Date.now() + 600);
  assert.equal(
    out.filter((m) => m.startsWith('CollectableCollected\n')).length,
    1,
  );
});

test('first grass hit persists as dirt, with no drop and no lost regrowth on restart', async (t) => {
  const { world, send, reload } = await localGame(t);
  const tile = { x: 270 * TILE + 16, y: 577 * TILE + 16 };
  send('PlayerUpdateUDP', { ...tile, y: tile.y + 16 });
  send('TileSetTypeFG', { ...tile, type: AIR });
  assert.equal(world.terrain.get(270, 577, true), -126);
  send('TileSetTypeFG', { ...tile, type: -127 });
  assert.equal(world.life.drops.size, 0);
  const back = reload();
  assert.equal(back.terrain.get(270, 577, true), -127);
  back.tick(Date.now() + 61000);
  assert.equal(back.terrain.get(270, 577, true), -126);
});

test('host size, HP, depth, loot, animal products and fish damage', async (t) => {
  const { enemySize, healthFor, enemyType } = await import('./life.js');
  const tar = -32768;
  for (const [height, large, medium] of [
    [18022, 5, 20],
    [16000, 15, 60],
    [10000, 30, 80],
  ]) {
    assert.deepEqual(
      [large - 1, large, medium - 1, medium].map((n) => enemySize(height, n)),
      [3, 2, 2, 1],
    );
  }
  assert.deepEqual(
    [18022, 14000, 10000].map((y) => enemyType(y, 12, 1, 0.75)),
    [tar, tar + 2, tar + 3],
  );
  assert.equal(enemyType(18022, 23, 1, 0.75), tar + 1);
  for (const [type, hp] of [
    [tar, [20, 100, 200]],
    [tar + 1, [20, 100, 200]],
    [tar + 2, [40, 200, 400]],
    [tar + 3, [60, 300, 600]],
  ])
    assert.deepEqual(
      [1, 2, 3].map((s) => healthFor(type, s)),
      hp,
    );
  const { world, p, send, out } = await localGame(t);
  for (const [type, product] of [
    [-128, 66],
    [-127, 122],
    [-126, 134],
  ]) {
    const m = [...world.life.mobs.values()].find((m) => m.type === type);
    assert.equal(m.size, 2);
    assert.equal(m.health, 100);
    Object.assign(p.profile, { x: m.x, y: m.y });
    send('MobDamage', { id: m.id, type: 1, damage: -1 });
    assert.equal(
      [...world.life.drops.values()].at(-1).packet.item_type,
      tar + product,
    );
  }
  assert.ok(
    out.includes(
      frame('InventoryRemove', { item_type: tar + 62, item_count: 1 }),
    ),
  );
  const [fish] = world.life.fish.values();
  assert.equal(fish.size, 2);
  Object.assign(p.profile, { x: fish.x, y: fish.y });
  send('MobDamage', { id: fish.id_byte, type: 2, damage: 99 });
  assert.equal(fish.stateHealth, 1);
  send('MobDamage', { id: fish.id_byte, type: 2, damage: 1 });
  assert.ok(!world.life.fish.has(fish.id_byte));
  const [enemy] = [...world.life.mobs.values()].filter(
    (m) => m.group === 'Enemy',
  );
  Object.assign(p.profile, { x: enemy.x, y: enemy.y });
  send('MobDamage', { id: enemy.id, type: 0, damage: enemy.health });
  const [loot, gold] = [...world.life.drops.values()]
    .slice(-2)
    .map((d) => d.packet.count);
  assert.equal(loot, [1, 5, 10][enemy.size - 1]);
  assert.ok(gold >= loot && gold < [5, 10, 20][enemy.size - 1]);
  world.tick(Date.now() + 31000);
  assert.ok([...world.life.mobs.values()].every((m) => !m.sheared));
});
