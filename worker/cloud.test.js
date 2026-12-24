import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { Miniflare } from 'miniflare';
import { frame } from './world.js';
import { spawn as legacySpawn } from './legacy.js';
import seeds from './seeds.js';
import {
  spawn,
  TILE,
  AIR,
  PIXELS,
  SIDE,
  Terrain,
  rollSeed,
} from './terrain.js';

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

async function open(mf, url = endpoint, headers) {
  const res = await mf.dispatchFetch(url, {
    headers: headers ?? {
      Upgrade: 'websocket',
      'X-World-Password': 'private',
      'X-Hinterlands-Entities': '2',
      'X-Hinterlands-Protocol': '4',
    },
  });
  assert.equal(res.status, 101);
  if (headers?.['Sec-WebSocket-Protocol'])
    assert.equal(
      res.headers.get('Sec-WebSocket-Protocol'),
      'hinterlands.cloud4',
    );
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
// Give existing gameplay scenarios supplies from an in-memory test harness,
// never a profile field or a client-accessible grant endpoint.
function supplies(p) {
  p.bag.exchange(
    [],
    [
      1, 2, 3, 16, 18, 20, 59, 60, 62, 65, 131, 117, 118, 119, 130, 180, 187,
    ].map((i) => [i - 32768, 20]),
  );
}
function runtime(stocked = false, bindings = {}) {
  return new Miniflare({
    modules: true,
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    scriptPath: 'worker/index.js',
    ...(stocked
      ? {
          script: `import { World } from './world.js';
      import main, {HinterlandsWorld} from './index.js';
      const login=World.prototype.login;
      World.prototype.login=function(p,d){login.call(this,p,d);(${supplies})(p);};
      export {HinterlandsWorld};export default main;`,
          scriptPath: 'worker/scenario.js',
        }
      : {}),
    compatibilityDate: '2026-03-01',
    compatibilityFlags: ['nodejs_compat'],
    durableObjects: {
      WORLDS: { className: 'HinterlandsWorld', useSQLite: true },
    },
    bindings: { WORLD_PASSWORD: 'private', ...bindings },
  });
}

test('workerd: two signed clients, world sync, authority, replay and reconnect', async (t) => {
  const mf = runtime(true);
  t.after(() => mf.dispose());
  const health = await mf.dispatchFetch('https://example.test/health');
  const info = await health.json();
  assert.equal(info.online, 0);
  assert.equal(info.protocol, 'cloud-4');
  assert.equal(info.inventory, 'world-account-character');
  assert.equal(info.deathDrops, true);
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
  supplies(p);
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
  const mf = runtime(true);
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
  for (let i = 0; i < tree.fruit_num; i++) {
    const fruit = await b.wait(
      'CollectableSpawn',
      (m) => m.item_type === -32768 + 113,
    );
    assert.equal(fruit.x, tree.x_tile * TILE);
    assert.ok([4, 8, 12, 20].includes(Math.abs(fruit.vel_init)));
    assert.deepEqual(
      await a.wait(
        'CollectableSpawn',
        (m) => m.collectable_id === fruit.collectable_id,
      ),
      fruit,
    );
    assert.equal(fruit.count, 1);
    assert.equal(fruit.y, (tree.y_tile + tree.height_tiles) * TILE);
  }
  assert.ok(
    !b.messages.some(
      ([k, m]) => k === 'CollectableSpawn' && m.item_type === -32768 + 114,
    ),
  );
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
  assert.equal(
    (await a.wait('ItemHeldChanged', (m) => m.armor_pos === 11)).player_id,
    b.id,
  );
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
    supplies(p);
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
  guest.send('PlayerUpdateUDP', { ...spawn, x: spawn.x - TILE });
  guest.send('ChestRequestItems', { chest_id: id });
  guest.send('PlayerUpdateUDP', spawn);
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

test('old join links and health checks reach the single Cloud world', async (t) => {
  const mf = runtime();
  t.after(() => mf.dispose());
  const old = await login(mf, pair(), 'Miner', endpoint + '?world=legacy');
  assert.deepEqual(await old.wait('PlayerPosInitial'), spawn);
  const fresh = await login(mf, pair(), 'Builder');
  assert.equal((await fresh.wait('PlayerInitial')).name, 'Miner');
  for (const query of ['', '?world=legacy']) {
    const health = await (
      await mf.dispatchFetch('https://example.test/health' + query)
    ).json();
    assert.equal(health.online, 2);
    assert.equal(health.endpoint, 'wss://example.test/play');
  }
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
  supplies(p);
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
    assert.ok(!m.hit);
    assert.equal(
      [...world.life.drops.values()].at(-1).packet.item_type,
      tar + product,
    );
  }
  assert.equal(p.bag.state.slots.find((s) => s[0] === tar + 62)[1], 19);
  const [fish] = world.life.fish.values();
  assert.equal(fish.size, 2);
  Object.assign(p.profile, { x: fish.x, y: fish.y });
  assert.equal(fish.stateHealth, 200);
  assert.ok(world.life.troutFits(fish.x, fish.y));
  send('MobDamage', { id: fish.id_byte, type: 2, damage: 199 });
  assert.equal(fish.stateHealth, 1);
  assert.equal(fish.state, 16);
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

// Use a message sent after the operation as a FIFO barrier. Absence checks
// don't rely on sleeps or waiting for a timeout on the receiving WebSocket.
async function barrier(sender, ...receivers) {
  const marker = `sync ${++sequence}`;
  sender.send('NetText2', { text: marker });
  for (const peer of receivers)
    await peer.wait('NetText2', (m) => m.text === marker);
}
let sequence = 0;
const has = (peer, kind) => peer.messages.some(([k]) => k === kind);
const attack = (from, to, damage = 25) =>
  from.send('PlayerPVPDamage', { id: to.id, id_damager: 99, dir: 1, damage });

test('workerd: targeted PvP, contact, chat privacy and late-join gear/pose/stats', async (t) => {
  const mf = runtime(true);
  t.after(() => mf.dispose());
  const a = await login(mf, pair(), 'Archer'),
    b = await login(mf, pair(), 'Knight');
  const pose = {
    UI_open_type: 0,
    blink_on: true,
    chat_open: false,
    curr_anim: 1,
    curr_anim_track2: 2,
    shield_size: 75,
    shooting_angle: -45,
  };
  const stats = { health: 82, breath: 80, hunger: 60 };
  a.send('PlayerUpdateUDP', { ...spawn, dir: -1, id_player: 99 });
  a.send('PlayerUpdateTCP', { ...pose, id_player: 99 });
  a.send('PlayerStats', { ...stats, id: 99 });
  a.send('BagAction', { op: 'equip', a: 26, b: -32768 + 180 });
  a.send('ItemHeldChanged', {
    player_id: 99,
    armor_pos: 10,
    item_held: -32768 + 117,
  });
  assert.deepEqual(await b.wait('PlayerBuff'), { type: -122, char_id: a.id });
  assert.equal(
    (await b.wait('ItemHeldChanged', (m) => m.armor_pos === 10)).player_id,
    a.id,
  );
  const c = await login(mf, pair(), 'Observer');
  const player = await c.wait('PlayerInitial', (m) => m.id === a.id);
  assert.equal(player.wings_equipped, -122);
  assert.equal(player.mainhand_equipped, -32768 + 117);
  for (const peer of [b, c]) {
    assert.deepEqual(await peer.wait('PlayerUpdateUDP'), {
      ...spawn,
      dir: -1,
      id_player: a.id,
    });
    assert.deepEqual(await peer.wait('PlayerUpdateTCP'), {
      ...pose,
      id_player: a.id,
    });
    assert.deepEqual(await peer.wait('PlayerStats'), { ...stats, id: a.id });
  }
  a.send('NetTextPM', {
    id: c.id,
    ids_recepients: [b.id, b.id, 99],
    text: 'private',
  });
  a.send('PlayerPushed', { id: b.id, pushed_x: 6 });
  attack(a, b);
  attack(a, a);
  attack(a, b, -1);
  await barrier(a, b, c);
  assert.deepEqual(await b.wait('NetTextPM'), {
    id: a.id,
    ids_recepients: [b.id],
    text: 'private',
  });
  assert.deepEqual(await b.wait('PlayerPushed'), { id: b.id, pushed_x: 6 });
  assert.deepEqual(await b.wait('PlayerPVPDamage'), {
    id: b.id,
    id_damager: a.id,
    dir: 1,
    damage: 25,
  });
  for (const peer of [a, b, c])
    for (const kind of ['NetTextPM', 'PlayerPushed', 'PlayerPVPDamage'])
      assert.ok(!has(peer, kind));
  b.send('PlayerTeamChange', { new_team: 1 });
  await a.wait('PlayerTeamChange', (m) => m.id === b.id && m.new_team === 1);
  attack(a, b);
  attack(b, a);
  await barrier(a, b);
  await barrier(b, a);
  assert.ok(!has(a, 'PlayerPVPDamage') && !has(b, 'PlayerPVPDamage'));
  a.send('PlayerTeamChange', { new_team: 2 });
  await b.wait('PlayerTeamChange', (m) => m.id === a.id && m.new_team === 2);
  b.send('PlayerTeamChange', { new_team: 2 });
  await a.wait('NetText2', (m) => m.text.includes('/accept Knight'));
  a.send('NetText2', { text: '/accept Knight' });
  await b.wait('PlayerTeamChange', (m) => m.id === b.id && m.new_team === 2);
  attack(a, b);
  await barrier(a, b);
  assert.ok(!has(b, 'PlayerPVPDamage'));
  c.send('PlayerTeamChange', { new_team: 4 });
  await a.wait('PlayerTeamChange', (m) => m.id === c.id && m.new_team === 4);
  attack(a, c);
  assert.equal((await c.wait('PlayerPVPDamage')).id_damager, a.id);
  for (const peer of [a, b, c]) peer.socket.close();
});

test('workerd: concurrent hits, kill attribution, duplicate death, revival and ID reuse', async (t) => {
  const mf = runtime();
  t.after(() => mf.dispose());
  const a = await login(mf, pair(), 'A'),
    b = await login(mf, pair(), 'B'),
    c = await login(mf, pair(), 'C');
  attack(a, b);
  await b.wait('PlayerPVPDamage');
  attack(c, b);
  await b.wait('PlayerPVPDamage');
  // The second hit arrived after the first one killed B. The victim reports A.
  const death = { id: 99, cause_of_death: -126, id_damager: a.id };
  b.send('PlayerStats', { id: 99, health: -3, hunger: 80, breath: 50 });
  b.send('PlayerDied', death);
  b.send('PlayerDied', death);
  attack(b, a);
  await barrier(b, a, c);
  for (const peer of [a, c]) {
    assert.equal((await peer.wait('PlayerStats')).health, 0);
    assert.deepEqual(await peer.wait('PlayerDied'), { ...death, id: b.id });
    assert.ok(!has(peer, 'PlayerDied') && !has(peer, 'PlayerPVPDamage'));
  }
  assert.ok(!has(b, 'PlayerDied'));
  const d = await login(mf, pair(), 'D');
  assert.equal((await d.wait('PlayerInitial', (m) => m.id === a.id)).kills, 1);
  assert.equal((await d.wait('PlayerInitial', (m) => m.id === c.id)).kills, 0);
  assert.equal((await d.wait('PlayerInitial', (m) => m.id === b.id)).deaths, 1);
  b.send('PlayerStats', { health: 100, hunger: 80, breath: 100 });
  await a.wait('PlayerStats', (m) => m.health === 100);
  attack(a, b);
  await b.wait('PlayerPVPDamage');
  a.socket.close();
  await b.wait('PlayerDisconnect', (m) => m.player_id === a.id);
  const replacement = await login(mf, pair(), 'New');
  assert.equal(replacement.id, a.id);
  b.send('PlayerDied', death);
  assert.equal((await replacement.wait('PlayerDied')).id_damager, 0);
  for (const peer of [b, c, d, replacement]) peer.socket.close();
});

test('workerd: ranged hits require matching shots, scoped to shooter, consumed and removed', async (t) => {
  const mf = runtime(true);
  t.after(() => mf.dispose());
  const a = await login(mf, pair(), 'Shooter'),
    b = await login(mf, pair(), 'Target');
  for (const dx of [500, 1000])
    b.send('PlayerUpdateUDP', { x: spawn.x + dx, y: spawn.y, dir: -1 });
  await a.wait('PlayerUpdateUDP', (m) => m.x === spawn.x + 1000);
  const shot = {
    x: 9012,
    y: 18924,
    id: -10,
    angle: 0,
    power: 127,
    type: -32768 + 118,
  };
  attack(a, b, 10);
  a.send('ProjectileSpawn', { ...shot, type: -32767 });
  a.send('PlayerPushed', { id: b.id, pushed_x: 6 });
  await barrier(a, b);
  for (const k of ['PlayerPVPDamage', 'ProjectileSpawn', 'PlayerPushed'])
    assert.ok(!has(b, k));
  for (const [offset, damage] of [
    [118, 10],
    [119, 20],
    [130, 40],
  ]) {
    const data = { ...shot, type: -32768 + offset };
    a.send('ProjectileSpawn', { ...data, owner_id: b.id });
    assert.deepEqual(await b.wait('ProjectileSpawn'), {
      ...data,
      owner_id: a.id,
    });
    b.send('ProjectileRemove', { id: shot.id, owner_id: a.id });
    await barrier(b, a);
    assert.ok(!has(a, 'ProjectileRemove'));
    attack(a, b, damage + 1);
    attack(a, b, damage);
    attack(a, b, damage);
    a.send('ProjectileRemove', { owner_id: b.id, id: shot.id });
    assert.deepEqual(await b.wait('ProjectileRemove'), {
      owner_id: a.id,
      id: shot.id,
    });
    assert.equal((await b.wait('PlayerPVPDamage')).damage, damage);
    assert.ok(!has(b, 'PlayerPVPDamage'));
  }
  a.send('ProjectileSpawn', shot);
  await b.wait('ProjectileSpawn');
  a.socket.close();
  assert.equal((await b.wait('ProjectileRemove')).owner_id, a.id);
  b.socket.close();
});

test('combat across seam, missed shot expiry and one-use long-distance bed respawn', async (t) => {
  const { world, p, send, out } = await localGame(t);
  const other = world.connect({ send: () => {} });
  world.receive(other, frame('Login', {}));
  world.receive(other, frame('Login', response(pair(), 'Other', other.nonce)));
  const bed = { x: 9024, y: 18880 };
  send('ItemPlaceInWorld', { ...bed, type: -32768 + 59 });
  send('SpawnSet', { bed_id: 1 });
  assert.equal(p.bed, 1);
  Object.assign(p.profile, { x: 8, y: 18000 });
  Object.assign(other.profile, { x: PIXELS - 8, y: 18000 });
  send('ProjectileSpawn', {
    x: -8,
    y: 18000,
    id: 9,
    angle: 180,
    power: 127,
    type: -32768 + 119,
  });
  world.tick(Date.now() + 11000);
  assert.equal(p.shots.size, 0);
  assert.ok(out.includes(frame('ProjectileRemove', { owner_id: p.id, id: 9 })));
  world.receive(
    other,
    frame('PlayerPVPDamage', { id: p.id, dir: 1, damage: 20 }),
  );
  assert.ok(out.some((msg) => msg.startsWith('PlayerPVPDamage\n')));
  send('PlayerDied', { cause_of_death: -126, id_damager: other.id });
  send('PlayerUpdateUDP', { x: 4000, y: 18000 });
  assert.equal(p.profile.x, 8);
  send('PlayerUpdateUDP', bed);
  assert.equal(p.profile.x, bed.x);
  send('PlayerStats', { health: 100, hunger: 90, breath: 90 });
  Object.assign(p.profile, { x: 8, y: 18000 });
  send('PlayerUpdateUDP', bed);
  assert.equal(p.profile.x, 8);
});

test('workerd: shared doors, signs, revoked access and removing someone else’s bed', async (t) => {
  const mf = runtime(true);
  t.after(() => mf.dispose());
  const owner = await login(mf, pair(), 'Builder'),
    guest = await login(mf, pair(), 'Visitor');
  const editor = (await owner.wait('PlayerInitial')).device_hashkey;
  const claim = { x_pos: 6, y_pos: 13 };
  owner.send('QuadOwnClaim', claim);
  await guest.wait('OwnedQuadNetwork');
  async function access(request_type) {
    owner.send('QuadOwnChangeAccess', {
      ...claim,
      device_hashkey_user: editor,
      request_type,
    });
    await guest.wait(
      'OwnedQuadNetwork',
      (q) => q.editors_device_hashkey.includes(editor) === (request_type === 0),
    );
  }
  async function place(x, offset) {
    owner.send('ItemPlaceInWorld', {
      x,
      y: 18496,
      type: -32768 + offset,
      dir: false,
    });
    return (await guest.wait('ItemPlaceInWorld', (m) => m.x === x)).id;
  }
  const door = await place(8960, 20),
    sign = await place(8992, 187),
    bed = await place(9056, 59);
  await access(0);
  guest.send('DoorInteract', { id: door, dir: true });
  guest.send('SignText', { sign_id: sign, text: 'Welcome!' });
  guest.send('SpawnSet', { bed_id: bed });
  assert.equal((await owner.wait('DoorInteract')).open, true);
  assert.equal((await owner.wait('SignText')).text, 'Welcome!');
  await guest.wait('PlayerPosInitial', (m) => m.x === 9056);
  await access(1);
  guest.send('DoorInteract', { id: door, dir: false });
  guest.send('SignText', { sign_id: sign, text: 'Changed' });
  await barrier(guest, owner);
  assert.ok(!has(owner, 'SignText') && !has(owner, 'DoorInteract'));
  const newcomer = await login(mf, pair(), 'Viewer');
  assert.equal((await newcomer.wait('DoorInteract')).open, true);
  assert.equal((await newcomer.wait('SignText')).text, 'Welcome!');
  await guest.wait('PlayerPosInitial'); // drain login position
  owner.send('WorldItemRemove', { id: bed });
  assert.deepEqual(await guest.wait('PlayerPosInitial'), spawn);
  for (const p of [owner, guest, newcomer]) p.socket.close();
});

test('a dropped stack transfers once to another live player, not the dead player or both', async (t) => {
  const { world, p, send, out } = await localGame(t);
  const received = [];
  const recipient = world.connect({ send: (m) => received.push(m) });
  world.receive(recipient, frame('Login', {}));
  world.receive(
    recipient,
    frame('Login', response(pair(), 'Recipient', recipient.nonce)),
  );
  const ground = { x: 9000, y: 578 * TILE };
  send('PlayerUpdateUDP', ground);
  world.receive(recipient, frame('PlayerUpdateUDP', ground));
  send('CollectableSpawn', {
    ...ground,
    item_type: -32765,
    count: 7,
    vel_init: 0,
  });
  assert.equal(world.life.drops.size, 1);
  const [thrown] = world.life.drops.keys();
  send('PlayerDied', { cause_of_death: -128, id_damager: recipient.id });
  assert.ok(p.dead);
  const now = Date.now();
  world.tick(now + 600);
  world.tick(now + 800);
  for (const messages of [out, received]) {
    const pickups = messages.filter((m) =>
      m.startsWith('CollectableCollected\n'),
    );
    assert.equal(pickups.length, 1);
    assert.equal(JSON.parse(pickups[0].split('\n')[1]).player_id, recipient.id);
    assert.ok(!messages.some((m) => m.startsWith('InventoryAdd\n')));
  }
  // The original throw is gone. Death stacks have their own pickup delay.
  assert.ok(!world.life.drops.has(thrown));
  world.tick(now + 1500);
  assert.equal(world.life.drops.size, 0);
  assert.equal(recipient.bag.state.slots.find(([id]) => id === item(3))[1], 20);
});

test('workerd: visitors only see claimed chest updates while standing on it', async (t) => {
  const mf = runtime(true);
  t.after(() => mf.dispose());
  const owner = await login(mf, pair(), 'Builder');
  const visitor = await login(mf, pair(), 'Visitor');
  owner.send('QuadOwnClaim', { x_pos: 6, y_pos: 13 });
  await visitor.wait('OwnedQuadNetwork');
  const pos = { x: 8960, y: 18624 };
  owner.send('ItemPlaceInWorld', { ...pos, type: item(60) });
  const chest = { chest_id: (await visitor.wait('ItemPlaceInWorld')).id };
  owner.send('ChestRequestItems', chest);
  await owner.wait('ChestSendItems');
  visitor.send('ChestRequestItems', chest);
  await visitor.wait('NetText2', (m) => m.text.includes('Stand directly'));
  assert.ok(!has(visitor, 'ChestSendItems'));
  visitor.send('PlayerUpdateUDP', pos);
  visitor.send('ChestRequestItems', chest);
  await visitor.wait('ChestSendItems');
  owner.send('ChestAddItem', {
    ...chest,
    chest_pos: 0,
    item_num: item(1),
    item_count: 2,
  });
  await visitor.wait('ChestAddItem');
  visitor.send('PlayerUpdateUDP', { ...pos, x: pos.x - TILE });
  await barrier(visitor, owner);
  owner.send('ChestRemoveAll', chest);
  await barrier(owner, visitor);
  assert.ok(!has(visitor, 'ChestRemoveAll'));
  owner.socket.close();
  visitor.socket.close();
});

test('claimed chest checks feet for each operation across the world seam', async (t) => {
  const { world, p, send, out } = await localGame(t);
  const x = PIXELS - TILE,
    y = 556 * TILE;
  world.move(p, { x, y }, Date.now());
  send('ItemPlaceInWorld', { x, y, type: item(60) });
  world.sql.exec("INSERT INTO claims VALUES(0,12,'other','Owner','[]')");
  const chest = { chest_id: 1 };
  const open = () => send('ChestRequestItems', chest);
  const views = () =>
    out.filter((m) => m.startsWith('ChestSendItems\n')).length;
  const stand = (dx, dy) =>
    send('PlayerUpdateUDP', { x: x + dx - 24, y: y + dy });
  // Even one pixel outside is too far; a sprite edge does not count.
  for (const [dx, dy] of [
    [-1, 0],
    [64, 0],
    [0, -1],
    [0, 64],
  ]) {
    stand(dx, dy);
    open();
  }
  assert.equal(views(), 0);
  stand(0, 0);
  open();
  assert.equal(views(), 1);
  send('WorldItemRemove', { id: 1, chest_id: 1 });
  assert.equal(world.sql.exec('SELECT * FROM fixtures').length, 1);
  send('ChestAddItem', {
    ...chest,
    chest_pos: 0,
    item_num: item(22),
    item_count: 4,
  });
  assert.equal(p.bag.has(item(22)), false);
  stand(64, 0);
  send('ChestRemoveAll', chest);
  assert.equal(p.bag.has(item(22)), false);
  assert.equal(p.chest, null);
  stand(63, 63);
  open();
  assert.equal(views(), 2);
  send('ChestRemoveAll', chest);
  assert.equal(p.bag.has(item(22)), true);
  p.loaded.delete(12 * 16);
  open();
  assert.equal(views(), 2);
});

test('/kill is self-only, drops once and uses the normal respawn path', async (t) => {
  const { world, p, send, out } = await localGame(t);
  const messages = [];
  const other = world.connect({ send: (msg) => messages.push(msg) });
  world.receive(other, frame('Login', {}));
  world.receive(other, frame('Login', response(pair(), 'Other', other.nonce)));
  const chat = (text) => send('NetText2', { text, id: other.id });
  chat('/kill Other');
  assert.ok(!p.dead && !other.dead);
  send('PlayerStats', { health: 75, hunger: 80, breath: 60 });
  p.chest = 42;
  chat('/kill');
  const drops = world.life.drops.size;
  assert.ok(drops > 0);
  chat('/kill');
  send('PlayerDied', { cause_of_death: -122 });
  assert.equal(world.life.drops.size, drops);
  assert.equal(p.chest, null);
  assert.equal(p.profile.deaths, 1);
  assert.equal(other.profile.kills, 0);
  assert.ok(p.dead && !other.dead);
  for (const list of [out, messages]) {
    const deaths = list.filter((m) => m.startsWith('PlayerDied\n'));
    assert.deepEqual(deaths, [
      frame('PlayerDied', { id: p.id, cause_of_death: -122, id_damager: 0 }),
    ]);
    assert.ok(
      list.some(
        (m) =>
          m.startsWith('PlayerStats\n') &&
          JSON.parse(m.split('\n')[1]).health === 0,
      ),
    );
  }
  send('PlayerStats', { health: 100, hunger: 100, breath: 100 });
  assert.equal(p.dead, false);
  assert.equal(p.respawn, null);
});

test('a cross-claim chest rechecks all four tiles after editor access changes', async (t) => {
  const { world, p, send, out } = await localGame(t);
  // x=263 is the last tile in column 5. The chest extends into column 6.
  send('PlayerUpdateUDP', { x: 270 * TILE, y: 580 * TILE });
  send('PlayerUpdateUDP', { x: 265 * TILE, y: 578 * TILE });
  send('ItemPlaceInWorld', { x: 263 * TILE, y: 578 * TILE, type: -32708 });
  send('ChestRequestItems', { chest_id: 1 });
  assert.equal(p.chest, 1);
  world.sql.exec("INSERT INTO claims VALUES(6,13,'other','Neighbor','[]')");
  const add = { chest_id: 1, chest_pos: 0, item_num: -32767, item_count: 3 };
  send('ChestAddItem', add);
  send('ChestRequestItems', { chest_id: 1 });
  assert.equal(out.filter((m) => m.startsWith('ChestSendItems\n')).length, 1);
  world.sql.exec('UPDATE claims SET editors=?', JSON.stringify([p.key]));
  send('ChestRequestItems', { chest_id: 1 });
  send('ChestAddItem', add);
  send('ChestRequestItems', { chest_id: 1 });
  const data = JSON.parse(out.at(-1).split('\n')[1]);
  assert.equal(data.item_count[0], 3);
});

const item = (offset) => -32768 + offset;
const count = (bag, id) =>
  bag.nums.reduce((n, v, i) => n + (v === item(id) ? bag.counts[i] : 0), 0);
test('Cloud peers see vanity over armor on changes and join, but the owner keeps both layers', async (t) => {
  const { world, p, send, out } = await localGame(t);
  const observe = (name) => {
    const messages = [];
    const peer = world.connect({ send: (m) => messages.push(m) });
    world.receive(peer, frame('Login', {}));
    world.receive(peer, frame('Login', response(pair(), name, peer.nonce)));
    return (kind) =>
      messages
        .filter((m) => m.startsWith(kind + '\n'))
        .map((m) => JSON.parse(m.split('\n')[1]));
  };
  const live = observe('Friend');
  // Actual player slot, vanity slot, public field, wood and alternate wearable.
  const outfits = [
    [0, 18, 'head', 136, 161],
    [2, 19, 'chest', 137, 149],
    [3, 20, 'shoulders', 147, 156],
    [4, 21, 'hands', 146, 155],
    [5, 22, 'waist', 142, 151],
    [6, 23, 'legs', 138, 150],
    [7, 24, 'feet', 145, 154],
  ];
  assert.ok(
    p.bag.exchange(
      [],
      outfits.flatMap(([, , , base, skin]) => [
        [item(base), 1],
        [item(skin), 1],
      ]),
    ),
  );
  const updates = () => live('ItemHeldChanged').filter((m) => m.armor_pos >= 0);
  for (const [baseSlot, vanity, , base, skin] of outfits) {
    send('ItemHeldChanged', { armor_pos: vanity, item_held: item(skin) });
    assert.deepEqual(updates().at(-1), {
      player_id: p.id,
      armor_pos: baseSlot,
      item_held: item(skin),
    });
    const before = updates().length;
    send('BagAction', { op: 'equip', a: baseSlot, b: item(base) });
    assert.equal(updates().length, before, 'armor is hidden by vanity');
  }
  const [view] = observe('Later')('PlayerInitial');
  const { gear } = JSON.parse(
    out
      .filter((m) => m.startsWith('Bag\n'))
      .at(-1)
      .split('\n')[1],
  );
  for (const [baseSlot, vanity, field, base, skin] of outfits) {
    assert.equal(view[field + '_equipped'], item(skin));
    assert.equal(gear[baseSlot], item(base));
    assert.equal(gear[vanity], item(skin));
    send('BagAction', { op: 'equip', a: vanity, b: item(0) });
    assert.deepEqual(updates().at(-1), {
      player_id: p.id,
      armor_pos: baseSlot,
      item_held: item(base),
    });
  }
});

test('workerd: private bags, no offline gear, no client grants and shared inventory across old links', async (t) => {
  const mf = runtime();
  t.after(() => mf.dispose());
  assert.equal(
    (
      await mf.dispatchFetch(endpoint, {
        headers: {
          Upgrade: 'websocket',
          'X-World-Password': 'private',
          'X-Hinterlands-Protocol': '3',
        },
      })
    ).status,
    426,
  );
  const key = pair(),
    alice = await open(mf),
    packet = response(key, 'Alice', alice.nonce);
  Object.assign(packet.profile, {
    hair_sel: 3,
    chest_sel: 1,
    head_equipped: item(161),
    wings_equipped: -122,
    money: 9999,
    items: [item(7)],
  });
  alice.send('Login', packet);
  await alice.wait('Finished');
  const original = await alice.wait('Bag');
  assert.equal(original.money, 0);
  assert.equal(count(original, 7), 0);
  assert.equal(original.gear[0], item(0));
  const friend = await login(mf, pair(), 'Friend');
  const view = await friend.wait('PlayerInitial');
  assert.equal(view.hair_sel, 3);
  assert.equal(view.chest_sel, 1);
  assert.equal(view.head_equipped, item(0));
  assert.equal(view.wings_equipped, -121);
  await friend.wait('Bag');
  alice.send('Bag', { ...original, money: 9999 });
  alice.send('InventoryAdd', { item_type: item(7), item_count: 999 });
  for (const [kind, data] of [
    ['BagAction', { op: 'equip', a: 0, b: item(161) }],
    ['BagAction', { op: 'craft', a: item(11), b: 999 }],
    ['BagAction', { op: 'delete', a: item(22), b: -10 }],
    [
      'CollectableSpawn',
      { x: 9011, y: 18923, item_type: item(7), count: 3, vel_init: 0 },
    ],
    ['ItemPlaceInWorld', { x: 9011, y: 18923, type: item(60) }],
    [
      'ProjectileSpawn',
      { x: 9011, y: 18923, type: item(118), angle: 0, power: 127, id: 1 },
    ],
  ]) {
    alice.send(kind, data);
    assert.deepEqual(await alice.wait('Bag'), original);
  }
  alice.send('BagAction', { op: 'delete', a: item(22), b: 3 });
  assert.equal(count(await alice.wait('Bag'), 22), 1);
  alice.socket.close();
  await friend.wait('PlayerDisconnect');
  assert.ok(
    !friend.messages.some(([kind]) =>
      [
        'Bag',
        'CollectableSpawn',
        'ItemPlaceInWorld',
        'ProjectileSpawn',
      ].includes(kind),
    ),
  );
  for (const [account, name, torches] of [
    [key, 'Second', 4],
    [pair(), 'Alice', 4],
    [key, ' ALICE ', 1],
  ]) {
    const session = await login(mf, account, name);
    assert.equal(count(await session.wait('Bag'), 22), torches);
    session.socket.close();
    await friend.wait('PlayerDisconnect');
  }
  const other = await login(mf, key, 'Alice', endpoint + '?world=legacy');
  assert.equal(count(await other.wait('Bag'), 22), 1);
  friend.socket.close();
  other.socket.close();
});

test('SQLite: restart without logout retains crafted, equipped, held and traded items, slots and gold', async (t) => {
  const { DatabaseSync } = await import('node:sqlite'),
    { World } = await import('./world.js');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const key = pair();
  function connect() {
    const w = new World({ exec: (q, ...args) => db.prepare(q).all(...args) }),
      out = [];
    const p = w.connect({ send: (m) => out.push(m) });
    const send = (kind, data) => w.receive(p, frame(kind, data));
    send('Login', {});
    send('Login', response(key, 'Miner', p.nonce));
    const bag = () =>
      JSON.parse(
        out
          .filter((m) => m.startsWith('Bag\n'))
          .at(-1)
          .split('\n')[1],
      );
    return {
      w,
      p,
      bag,
      send,
      act: (op, a, b = 1) => send('BagAction', { op, a, b }),
    };
  }
  const { w, p, bag, send, act } = connect();
  const pos = w.life.villagers()[0];
  Object.assign(p.profile, { x: pos.x, y: pos.y });
  w.life.drop(pos.x, pos.y, item(13), 15);
  w.life.drop(pos.x, pos.y, item(160), 101);
  for (const id of [...w.life.drops.keys()]) w.life.removeDrop(id, p);
  act('craft', item(19), 999);
  assert.equal(count(bag(), 19), 1);
  assert.equal(count(bag(), 13), 5);
  act('craft', item(136));
  assert.equal(count(bag(), 136), 0);
  send('ItemPlaceInWorld', { x: Math.round(pos.x), y: pos.y, type: item(19) });
  act('craft', item(136));
  assert.equal(count(bag(), 136), 1);
  assert.equal(count(bag(), 13), 1);
  act('equip', 0, item(136));
  act('equip', 27, item(25));
  act('quick', 1);
  act('move', 1, 0);
  act('sell', item(13));
  act('buy', item(63));
  act('use', item(63));
  const saved = bag();
  assert.equal(saved.money, 56);
  assert.equal(count(saved, 62), 1);
  assert.equal(count(saved, 63), 0);
  assert.equal(saved.nums[0], item(25));
  assert.equal(saved.gear[27], item(25));
  assert.equal(saved.gear[0], item(136));
  assert.equal(saved.quick, 1);
  const back = connect();
  assert.deepEqual(back.bag(), saved);
  assert.equal(back.p.profile.head_equipped, item(136));
  back.act('delete', item(136));
  assert.equal(back.bag().gear[0], item(0));
});

test('chest moves conserve stacks on duplicate withdrawals, rejected deposits and full bags', async (t) => {
  const { p, world, send } = await localGame(t);
  send('ItemPlaceInWorld', { x: 9024, y: 18880, type: item(60) });
  const chest = { chest_id: 1 };
  send('ChestRequestItems', chest);
  const slot = { ...chest, chest_pos: 0, item_num: item(22), item_count: 4 };
  const contents = () =>
    JSON.parse(
      world.sql.exec('SELECT contents FROM fixtures WHERE id=1')[0].contents,
    );
  send('ChestAddItem', slot);
  send('ChestAddItem', slot);
  assert.equal(p.bag.has(item(22)), false);
  assert.deepEqual(contents()[0], [item(22), 4]);
  send('ChestRemoveItemCount', slot);
  send('ChestRemoveItemCount', slot);
  assert.deepEqual(
    p.bag.state.slots.find(([id]) => id === item(22)),
    [item(22), 4],
  );
  send('ChestAddItem', slot);
  while (p.bag.state.slots.length < 100)
    assert.ok(p.bag.exchange([], [[item(1), 999]]));
  send('ChestRemoveAll', chest);
  assert.deepEqual(contents()[0], [item(22), 4]);
  assert.equal(p.bag.has(item(22)), false);
});

test('mining either layer drops one unthrown pickup, not a tree burst', async (t) => {
  const { world, send, out } = await localGame(t);
  const col = 280,
    row = 578;
  for (const fg of [true, false]) {
    world.terrain.set(col, row, fg, -127);
    out.length = 0;
    const edit = { x: col * TILE + 10.5, y: row * TILE + 19.75, type: AIR };
    const kind = fg ? 'TileSetTypeFG' : 'TileSetTypeBG';
    send(kind, edit);
    send(kind, edit);
    const drops = out.filter((m) => m.startsWith('CollectableSpawn\n'));
    assert.equal(drops.length, 1);
    const d = JSON.parse(drops[0].split('\n')[1]);
    assert.equal(d.count, 1);
    assert.equal(d.vel_init, 0);
    assert.equal(d.x, col * TILE + (fg ? 3 : 10));
    assert.equal(d.y, row * TILE + (fg ? 3 : 19));
    const state = world.life.drops.get(d.collectable_id);
    assert.equal(state.ready - state.stepAt, 1250);
  }
});

test('workerd: mine, collect exactly once, reconnect and spend only the mined block', async (t) => {
  const mf = runtime();
  t.after(() => mf.dispose());
  const key = pair(),
    miner = await login(mf, key, 'Digger');
  const tile = { x: 270 * TILE + 16, y: 577 * TILE + 16 };
  await miner.wait('Bag');
  miner.send('PlayerUpdateUDP', { ...tile, y: tile.y + 16 });
  const edit = (p, type) => p.send('TileSetTypeFG', { ...tile, type });
  edit(miner, -127);
  edit(miner, AIR);
  const mined = await miner.wait('CollectableSpawn');
  assert.equal(mined.count, 1);
  assert.equal(mined.vel_init, 0);
  assert.equal(mined.x, 270 * TILE + 3);
  assert.equal(mined.y, 577 * TILE + 3);
  await miner.wait('CollectableCollected');
  assert.equal(
    count(await miner.wait('Bag', (bag) => count(bag, 1) > 0), 1),
    1,
  );
  const observer = await login(mf, pair(), 'Observer');
  miner.socket.close();
  await observer.wait('PlayerDisconnect');
  const back = await login(mf, key, 'Digger');
  assert.equal(count(await back.wait('Bag'), 1), 1);
  edit(back, -127);
  assert.equal(count(await back.wait('Bag'), 1), 0);
  await observer.wait('TileSetTypeFG', (m) => m.type === -127);
  back.send('TileSetTypeFG', { ...tile, y: tile.y + TILE, type: -127 });
  assert.equal((await back.wait('TileSetTypeFG')).type, AIR);
  back.socket.close();
  observer.socket.close();
});

test('tar attack stays active through windup, ends on separation or death, and never turns animals into attackers', async (t) => {
  const { world, p, out } = await localGame(t);
  const { life } = world;
  life.mobs.clear();
  const x = 281 * TILE,
    y = 578 * TILE;
  Object.assign(p.profile, { x: x + 32, y });
  const mobs = [-32768, -32766, -32765, -32767, -128].map((type, id) => ({
    id,
    type,
    group: id === 4 ? 'LiveStock' : 'Enemy',
    size: 2,
    state: 0,
    x,
    y,
    dir: 1,
    vy: 0,
    health: 100,
    hitAt: 0,
  }));
  for (const mob of mobs) life.mobs.set(mob.id, mob);
  const start = Date.now();
  life.last = start;
  out.length = 0;
  for (let i = 1; i <= 15; i++) world.tick(start + i * 100);
  const attacks = out
    .filter((m) => m.startsWith('EnemyUpdateTCP\n'))
    .map((m) => JSON.parse(m.split('\n')[1]))
    .filter((m) => m.state === 8);
  assert.deepEqual(
    attacks.map((m) => m.id_entity),
    [0, 1, 2],
  );
  assert.ok(!out.some((m) => m.startsWith('PlayerPVPDamage\n')));
  for (const m of mobs.slice(0, 3))
    assert.deepEqual([m.state, m.x, m.y], [8, x, y]);
  assert.notEqual(mobs[3].state, 8);
  assert.notEqual(mobs[4].state, 8);
  p.profile.y = y + 160;
  world.tick(start + 1600);
  assert.equal(mobs[1].state, 0);
  Object.assign(p.profile, { x: mobs[1].x, y: mobs[1].y });
  world.tick(start + 1700);
  assert.equal(mobs[1].state, 8);
  p.dead = true;
  world.tick(start + 1800);
  assert.equal(mobs[1].state, 0);
});

test('cutting a cherry tree scatters individual logs and fruit; pickups and crafting conserve amounts', async (t) => {
  const { world, p, out, send } = await localGame(t);
  const pos = { x_tile: 56, y_tile: 548 },
    x = 56 * TILE,
    y = 548 * TILE;
  Object.assign(p.profile, { x, y });
  world.stream(p);
  const tree = world.plants.at(56, 548);
  assert.equal(tree.type, 1);
  // Independent APK rolls may coincide; there is no forced fan or offset.
  const random = t.mock.method(Math, 'random', () => 0);
  out.length = 0;
  send('TreeRemove', pos);
  send('TreeRemove', pos);
  random.mock.restore();
  const drops = out
    .filter((m) => m.startsWith('CollectableSpawn\n'))
    .map((m) => JSON.parse(m.split('\n')[1]));
  const total = tree.height_tiles + tree.fruit_num;
  assert.equal(drops.length, total);
  assert.equal(new Set(drops.map((d) => d.collectable_id)).size, total);
  assert.deepEqual(
    drops.slice(0, 8).map((d) => d.vel_init),
    Array(8).fill(-4),
  );
  for (const [index, d] of drops.entries()) {
    assert.equal(d.count, 1);
    assert.equal(d.x, x);
    assert.equal(d.y, y + TILE * Math.min(index + 1, tree.height_tiles));
    assert.equal(d.item_type, item(index < tree.height_tiles ? 52 : 70));
  }
  const now = Date.now();
  for (let ms = 100; ms <= 1000; ms += 100) world.tick(now + ms);
  const positions = [...world.life.drops.values()].map((d) => d.packet.x);
  assert.equal(positions.length, total);
  assert.ok(positions.some((pos) => pos < x));
  for (let ms = 1100; ms <= 2200; ms += 100) world.tick(now + ms);
  assert.equal(world.life.drops.size, 0);
  assert.equal(
    out.filter((m) => m.startsWith('CollectableCollected\n')).length,
    total,
  );
  const quantity = (id) =>
    p.bag.state.slots.find(([n]) => n === item(id))?.[1] ?? 0;
  assert.equal(quantity(52), tree.height_tiles);
  assert.equal(quantity(70), tree.fruit_num);
  send('BagAction', { op: 'craft', a: item(13), b: 1 });
  assert.equal(quantity(52), tree.height_tiles - 1);
  assert.equal(quantity(13), 4);
  const seeds = quantity(16);
  send('BagAction', { op: 'use', a: item(70), b: 1 });
  assert.equal(quantity(16), seeds + 1);
});

test('restored login retains SQLite bag and claim, requires device grant and fresh proof', async (t) => {
  const { reload } = await localGame(t);
  const root = pair(),
    backup = pair();
  const spki = (k) => k.publicKey.export({ type: 'spki', format: 'der' });
  const grant = sign(
    'sha256',
    Buffer.concat([
      Buffer.from('Hinterlands:account-recovery:v1:'),
      spki(backup),
    ]),
    root.privateKey,
  );
  const chain = bytes(Buffer.concat([spki(root), spki(backup), grant]));
  function connect(tag) {
    const world = reload();
    const p = world.connect({ send() {} });
    world.receive(p, frame('Login', {}));
    const packet = tag(p.nonce);
    world.receive(p, frame('Login', packet));
    return { world, p, packet };
  }
  const old = connect((n) => response(root, 'Owner', n));
  old.world.receive(old.p, frame('QuadOwnClaim', { x_pos: 3, y_pos: 4 }));
  assert.equal(old.world.claimAt(3, 4).owner, old.p.key);
  assert.ok(old.p.bag.pickup(item(53), 12));
  const recover = (n) => ({
    ...response(backup, 'Owner', n),
    publicKey: chain,
  });
  const restored = connect(recover);
  assert.equal(restored.p.key, old.p.key);
  assert.equal(restored.world.claimAt(3, 4).owner, restored.p.key);
  assert.deepEqual(restored.p.bag.state.slots, old.p.bag.state.slots);
  assert.throws(() => connect(() => restored.packet));
  assert.throws(() =>
    connect((n) => ({ ...response(pair(), 'Owner', n), publicKey: chain })),
  );
  chain[183] ^= 1;
  assert.throws(() => connect(recover));
});

test('death spills the authoritative stacks once, clears equipped aliases and saves spawn even on disconnect', async (t) => {
  const { reload } = await localGame(t);
  const key = pair();
  function join() {
    const w = reload(),
      out = [];
    const p = w.connect({ send: (m) => out.push(m) });
    const send = (kind, data) => w.receive(p, frame(kind, data));
    send('Login', {});
    send('Login', response(key, 'Traveler', p.nonce));
    const packets = (kind) =>
      out
        .filter((m) => m.startsWith(kind + '\n'))
        .map((m) => JSON.parse(m.split('\n')[1]));
    return { w, p, send, packets };
  }
  const start = join();
  const away = { x: 64, y: 17000 };
  Object.assign(start.p.profile, away);
  start.w.leave(start.p);
  const { w, p, send, packets } = join();
  assert.deepEqual(packets('PlayerPosInitial'), [away, spawn]);
  assert.ok(
    p.bag.exchange(
      [],
      [
        [item(7), 83],
        [item(136), 1],
        [item(24), 2],
        [item(160), 12],
      ],
    ),
  );
  send('BagAction', { op: 'equip', a: 0, b: item(136) });
  send('BagAction', { op: 'equip', a: 27, b: item(136) });
  assert.equal(p.profile.head_equipped, item(136));
  const death = { cause_of_death: -128, x: 300, y: 500, items: [item(99)] };
  send('PlayerDied', death);
  send('PlayerDied', death);
  const drops = packets('CollectableSpawn');
  assert.deepEqual(
    drops.map((d) => [d.item_type - item(0), d.count]),
    [
      [24, 2],
      [27, 1],
      [22, 4],
      [139, 1],
      [140, 1],
      [141, 1],
      [7, 83],
      [136, 1],
    ],
  );
  assert.ok(
    drops.every((d) => d.x === away.x && d.y === away.y && d.vel_init !== 0),
  );
  assert.equal(p.profile.head_equipped, item(0));
  const after = packets('Bag').at(-1);
  assert.equal(after.money, 12);
  assert.deepEqual(
    after.nums.filter((n) => n !== item(0)),
    [24, 25, 26].map(item),
  );
  assert.equal(after.gear[27], item(24));
  assert.deepEqual(packets('PlayerPosInitial').at(-1), spawn);
  send('CollectableSpawn', {
    ...away,
    item_type: item(24),
    count: 1,
    vel_init: 0,
  });
  send('BagAction', { op: 'equip', a: 27, b: item(25) });
  assert.deepEqual(packets('Bag').at(-1), after);
  assert.equal(w.life.drops.size, drops.length);
  w.leave(p);
  const back = join();
  assert.deepEqual(back.packets('PlayerPosInitial'), [spawn]);
  assert.deepEqual(back.packets('Bag')[0], after);
});

test('old bags regain missing wooden tools once without overwriting better tools or generating sale income', async (t) => {
  const { reload } = await localGame(t);
  const key = pair();
  function login() {
    const w = reload(),
      p = w.connect({ send() {} });
    w.receive(p, frame('Login', {}));
    w.receive(p, frame('Login', response(key, 'Old save', p.nonce)));
    return { w, p };
  }
  const before = login(),
    old = before.p.bag.state;
  old.slots = [
    [item(28), 1],
    [item(25), 1],
  ];
  old.gear.fill(item(0));
  old.gear[15] = old.gear[27] = item(28);
  before.p.bag.save();
  const { w, p } = login();
  const saved = structuredClone(p.bag.state);
  assert.deepEqual(
    saved.slots,
    [28, 25, 24, 26].map((n) => [item(n), 1]),
  );
  assert.equal(saved.gear[15], item(28));
  assert.equal(saved.gear[17], item(26));
  Object.assign(p.profile, w.life.villagers()[0]);
  assert.equal(p.bag.command({ op: 'sell', a: item(24), b: 1 }), false);
  assert.deepEqual(login().p.bag.state, saved);
  w.receive(p, frame('PlayerDied', { cause_of_death: -126 }));
  w.receive(p, frame('PlayerStats', { health: 100, hunger: 100, breath: 100 }));
  assert.equal(p.dead, false);
  assert.deepEqual({ x: p.profile.x, y: p.profile.y }, spawn);
  assert.deepEqual(p.bag.state.gear.slice(15, 18), [24, 25, 26].map(item));
});

test('all five ores match original 0.449 height ranges and saved edits override generation', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec: (q, ...args) => db.prepare(q).all(...args) };
  const terrain = new Terrain(sql);
  // Per-material [count, lowest row, highest row] measured from the pinned
  // BiomeCreator output, not the nominal depth constants (region vs tile).
  const ores = Array.from({ length: 5 }, () => [0, SIDE, -1]);
  for (let x = 0; x < SIDE; x++)
    for (let y = 0; y < SIDE; y++) {
      const band = ores[terrain.get(x, y, true) + 120];
      if (!band) continue;
      band[0]++;
      band[1] = Math.min(band[1], y);
      band[2] = Math.max(band[2], y);
    }
  assert.deepEqual(ores, [
    [1020, 0, 554],
    [1261, 0, 622],
    [140, 0, 551],
    [161, 22, 553],
    [205, 0, 553],
  ]);
  assert.equal(terrain.get(418, 553, true), -116);
  assert.equal(terrain.get(418, 154, true), -125);
  terrain.set(418, 553, true, AIR);
  terrain.set(418, 154, true, -116);
  const back = new Terrain(sql);
  assert.equal(back.get(418, 553, true), AIR);
  assert.equal(back.get(418, 154, true), -116);
});

test('classic shores stream all five vanilla cacti rooted in sand', async (t) => {
  const { world, p, out } = await localGame(t);
  for (const x of [281, 415]) {
    Object.assign(p.profile, {
      x: x * TILE,
      y: world.terrain.surface(x) * TILE,
    });
    world.stream(p);
  }
  const plants = out
    .filter((m) => m.startsWith('TreeNetwork\n'))
    .map((m) => JSON.parse(m.split('\n')[1]))
    .filter((m) => m.type === 6);
  assert.deepEqual(
    [...new Set(plants.map((m) => m.x_tile))].sort((a, b) => a - b),
    [274, 281, 289, 415, 419],
  );
  for (const m of plants)
    assert.equal(world.terrain.get(m.x_tile, m.y_tile - 1, true), -112);
});

test('MobDamage interrupts attacks, preserves the first stun deadline and relaunches in air', async (t) => {
  const { world, p, send, out } = await localGame(t);
  const { life } = world;
  const x = 3200,
    y = 3200;
  Object.assign(p.profile, { x, y });
  life.populate = () => {};
  life.solid = (_, py) => py < y;
  life.mobs.clear();
  const m = {
    id: 42,
    type: -32766,
    group: 'Enemy',
    size: 2,
    state: 8,
    x,
    y,
    dir: -1,
    vy: 0,
    health: 100,
    hitAt: 0,
  };
  life.mobs.set(m.id, m);
  let now = Date.now();
  const start = now;
  t.mock.method(Date, 'now', () => now);
  const strike = (dir) =>
    send('MobDamage', { id: 42, type: 0, damage: 10, dir, x: 0, y: 0 });
  strike(1);
  strike(-1);
  assert.deepEqual([m.health, m.state, m.hit.vx, m.hit.vy], [90, 13, 42, 7]);
  life.tick((now += 19));
  assert.equal(m.x, x);
  life.tick(++now);
  assert.equal(m.x, x + 21);
  assert.equal(m.y, y + 6.45);
  assert.ok(
    out.some(
      (s) =>
        s.startsWith('EnemyUpdateUDP\n') &&
        JSON.parse(s.split('\n')[1]).x === x + 21,
    ),
  );
  now = start + 480;
  strike(-1);
  assert.ok(m.x > x + 90);
  assert.equal(m.hit.vx, -28);
  const before = m.x;
  life.tick((now += 20));
  assert.equal(m.state, 13);
  p.profile.x = x - 200;
  life.tick((now += 100));
  assert.equal(m.state, 0);
  assert.ok(m.x < before - 60);
  p.profile.x = m.x;
  life.tick((now += 100));
  assert.equal(m.state, 8);
  life.tick((now = start + 1000));
  assert.ok(!m.hit);
  assert.equal(m.y, y);
  p.profile.x = m.x;
  life.tick((now += 100));
  assert.equal(m.state, 8);
});

test('knockback resolves the whole hitbox against walls and ceilings and wraps at the seam', async (t) => {
  const {
    world: { life },
  } = await localGame(t);
  const m = { type: -128, group: 'LiveStock', size: 2, x: 320, y: 320, vy: 0 };
  life.solid = (x, y) =>
    y < 320 || y >= 416 || (x >= 416 && y >= 352 && y < 384);
  life.knockBack(m, 1, 0);
  assert.equal(m.state, 16);
  life.stepHit(m, 240);
  assert.equal(m.x, 416 - 70.4);
  assert.ok(m.y <= 416 - 70.4);
  life.stepHit(m, 600);
  assert.equal(m.y, 320);
  m.x = 0.5;
  life.knockBack(m, -1, 600);
  life.stepHit(m, 620);
  assert.equal(m.x, PIXELS - 0.5);
});

test('livestock walk with the original rectangle and fixed steps, jump at walls and graze without mining', async (t) => {
  const {
    world: { life, terrain },
  } = await localGame(t);
  const animal = () => ({
    group: 'LiveStock',
    type: -128,
    size: 2,
    state: 1,
    health: 100,
    dir: 1,
    x: 320,
    y: 320,
    vy: 0,
  });
  let wall = false;
  life.solid = (x, y) => y < 320 || (wall && x >= 416 && y < 352);
  terrain.get = (_, row) => (row === 9 ? -126 : AIR);
  const sheep = animal(),
    cow = { ...animal(), type: -127 };
  life.walkStock(sheep, 0.1);
  for (let i = 0; i < 5; i++) life.walkStock(cow, 0.02);
  assert.equal(sheep.x, cow.x);
  assert.equal(sheep.x, 323.5);
  assert.deepEqual([sheep.walk.width, sheep.walk.height], [70.4, 70.4]);
  life.walkStock(sheep, 0.1);
  assert.equal(sheep.walk.vx, 1.25);
  wall = true;
  assert.equal(life.fits(352, 320, sheep.walk), false);
  for (let i = 0; i < 30 && !sheep.walk.wall; i++) life.walkStock(sheep, 0.02);
  assert.equal(sheep.x, 416 - 70.4);
  life.walkStock(sheep, 0.02);
  assert.equal(sheep.y, 329.45);
  wall = false;
  for (let i = 0; i < 50; i++) life.walkStock(cow, 0.1);
  assert.equal(cow.state, 0);
  const grazing = cow.x;
  for (let i = 0; i < 49; i++) life.walkStock(cow, 0.1);
  assert.equal(cow.x, grazing);
  life.walkStock(cow, 0.1);
  assert.equal(cow.state, 1);
  const chicken = { ...animal(), type: -126, x: PIXELS - 0.25 };
  life.walkStock(chicken, 0.02);
  assert.equal(chicken.x, 0.25);
});

test('workerd: restart is disabled by default and cannot reuse the join password', async (t) => {
  for (const bindings of [
    {},
    { RESTART_TOKEN: 'short' },
    { RESTART_TOKEN: 'a'.repeat(32), WORLD_PASSWORD: 'a'.repeat(32) },
  ]) {
    const mf = runtime(false, bindings);
    t.after(() => mf.dispose());
    assert.equal(
      (await mf.dispatchFetch('https://example.test/admin')).status,
      404,
    );
    assert.equal(
      (
        await mf.dispatchFetch(
          'https://example.test/admin/restart?world=classic',
          { method: 'POST' },
        )
      ).status,
      404,
    );
  }
});

test(
  'workerd: confirmed host restart saves positions, closes pending logins and old links',
  { timeout: 15000 },
  async (t) => {
    const token = 'test-only-restart-token-'.repeat(2);
    const mf = runtime(false, { RESTART_TOKEN: token });
    t.after(() => mf.dispose());
    const url = 'https://example.test/admin';
    const page = await mf.dispatchFetch(url);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(!html.includes(token));
    new Function(html.match(/<script[^>]*>([^]*?)<\/script>/)[1]);
    const key = pair();
    const classic = await login(mf, key, 'Host');
    const pending = await open(mf);
    const legacy = await login(mf, pair(), 'Other', endpoint + '?world=legacy');
    const feet = { x: 270 * TILE + 16, y: 578 * TILE };
    classic.send('PlayerUpdateUDP', feet);
    classic.send('QuadOwnClaim', { x_pos: 6, y_pos: 13 });
    await classic.wait('OwnedQuadNetwork');
    const restart = (secret, world = 'classic', confirm = 'classic') =>
      mf.dispatchFetch(url + '/restart?world=' + world, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + secret,
          'X-Confirm-Restart': confirm,
        },
      });
    assert.equal(
      (await mf.dispatchFetch(url + '/restart?world=classic')).status,
      405,
    );
    assert.equal((await restart('private')).status, 403);
    assert.equal((await restart('x'.repeat(token.length))).status, 403);
    assert.equal((await restart(token, 'legacy', 'legacy')).status, 400);
    assert.equal((await restart(token, 'other', 'other')).status, 400);
    const close = ({ socket }) =>
      new Promise((resolve) =>
        socket.addEventListener('close', (e) => resolve(e.code), {
          once: true,
        }),
      );
    const closed = Promise.all([close(classic), close(pending), close(legacy)]);
    const result = await restart(token);
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), {
      world: 'classic',
      disconnected: 2,
    });
    assert.deepEqual(await closed, [4010, 4010, 4010]);
    const after = await login(mf, key, 'Host');
    assert.deepEqual(await after.wait('PlayerPosInitial'), feet);
    assert.equal((await after.wait('OwnedQuadNetwork')).owner_name, 'Host');
    after.socket.close();
  },
);

test('workerd: 12 signed players per world, reject the 13th and reuse vacated IDs', async (t) => {
  const mf = runtime();
  t.after(() => mf.dispose());
  const peers = [];
  for (let i = 1; i <= 12; i++) {
    const p = await login(mf, pair(), 'Miner' + i);
    assert.equal(p.id, i);
    peers.push(p);
  }
  const status = await (
    await mf.dispatchFetch('https://example.test/health')
  ).json();
  assert.equal(status.capacity, 12);
  assert.equal(status.online, 12);
  const full = await mf.dispatchFetch(endpoint, {
    headers: {
      Upgrade: 'websocket',
      'X-World-Password': 'private',
      'X-Hinterlands-Protocol': '4',
    },
  });
  assert.equal(full.status, 503);
  peers[9].socket.close();
  await peers[0].wait('PlayerDisconnect', (d) => d.player_id === 10);
  peers[9] = await login(mf, pair(), 'NewMiner');
  assert.equal(peers[9].id, 10);
  for (const p of peers) p.socket.close();
});

test('NPCs move, stop their walk animation at rest and sync live coordinates on join', async (t) => {
  const { world, p, out } = await localGame(t);
  const life = world.life;
  const [npc] = life.villagers();
  const x = npc.x;
  out.length = 0;
  world.tick(1000);
  assert.ok(npc.x > x);
  const updates = (k) =>
    out
      .filter((m) => m.startsWith(k + '\n'))
      .map((m) => JSON.parse(m.split('\n')[1]));
  assert.equal(updates('NPCUpdateUDP').find((d) => d.id === npc.id).x, npc.x);
  assert.ok(updates('NPCUpdateTCP').find((d) => d.id_npc === npc.id).vel_x > 0);
  npc.walk.turn = 0;
  world.tick(1100);
  assert.equal(npc.walk.vx, 0);
  assert.equal(
    updates('NPCUpdateTCP')
      .filter((d) => d.id_npc === npc.id)
      .at(-1).vel_x,
    0,
  );
  const stopped = npc.x;
  world.tick(1200);
  assert.equal(npc.x, stopped);
  out.length = 0;
  life.sendVillagers(p);
  assert.deepEqual(updates('NPCInitial')[0], {
    id: npc.id,
    x: stopped,
    y: npc.y,
  });
  assert.equal(updates('NPCUpdateUDP')[0].x, stopped);
});

test('injured livestock leave sneak, run at the full APK cap and never pause to graze', async (t) => {
  const {
    world: { life },
  } = await localGame(t);
  life.solid = (_, y) => y < 320;
  for (const type of [-128, -127, -126]) {
    const m = {
      x: 320,
      y: 320,
      vy: 0,
      group: 'LiveStock',
      type,
      dir: -1,
      size: 2,
      health: 99,
    };
    life.knockBack(m, 1, 0);
    assert.equal(m.hit.vx, 42);
    for (const [now, speed] of [
      [20, 1],
      [40, 2],
      [60, 2.5],
    ]) {
      life.stepHit(m, now);
      assert.equal(m.hit.vx, speed);
    }
    life.stepHit(m, 400);
    const x = m.x;
    life.stepHit(m, 500);
    assert.ok(m.x > x);
    life.walkStock(m, 0.1);
    assert.equal(m.walk.vx, 2.5);
    const start = m.x;
    life.walkStock(m, 0.4);
    assert.ok(Math.abs(m.x - start - 50) < 1e-6);
    assert.equal(m.state, 1);
  }
});

test('tar reach follows facing direction, including the seam; enemy bodies cannot pass through walls', async (t) => {
  const { mobBox, tarInReach } = await import('./life.js');
  const {
    world: { life },
  } = await localGame(t);
  for (const size of [1, 2, 3]) {
    const width = size * 32 * 1.1;
    for (const type of [-32768, -32766, -32765])
      assert.deepEqual(mobBox(type, size), { width, height: width * 0.8 });
    assert.deepEqual(mobBox(-32767, size), { width: width / 2, height: width });
    const m = { x: PIXELS - 16, y: 320, dir: 1, size };
    const player = { x: width - 16 + 2, y: 320 };
    assert.ok(tarInReach(m, player));
    m.dir = -1;
    assert.ok(!tarInReach(m, player));
    assert.ok(!tarInReach(m, { x: m.x, y: m.y + width * 1.2 + 1 }));
  }
  life.solid = (x, y) => y < 320 || (x >= 416 && y >= 352 && y < 384);
  const m = {
    type: -32766,
    x: 320,
    y: 320,
    vy: 0,
    dir: 1,
    size: 2,
    health: 180,
    state: 0,
  };
  life.moveMob(m, [], 0.02);
  m.walk.decision = 0;
  life.moveMob(m, [{ x: 500, y: 320 }], 0.4);
  assert.equal(m.x, 416 - 70.4);
  assert.equal(m.walk.wall, true);
  assert.equal(m.walk.height, 70.4 * 0.8);
});

test('unchanged terrain packets are shared and edits invalidate only their own leaf', async (t) => {
  const {
    world: { terrain },
  } = await localGame(t);
  const first = terrain.packets(0),
    second = terrain.packets(1);
  assert.equal(terrain.packets(0), first);
  terrain.set(0, 0, true, terrain.get(0, 0, true) === AIR ? -125 : AIR);
  assert.notDeepEqual(terrain.packets(0), first);
  assert.equal(terrain.packets(1), second);
});

test('position fanout skips distant players and resyncs even a stationary mob on re-entry', async (t) => {
  const { world, p, out } = await localGame(t);
  const mob = { x: PIXELS - 16, y: 320, dir: 1 };
  const update = (changed) =>
    world.life.motion([p], mob, 'EnemyUpdateUDP', { id_entity: 42 }, changed);
  Object.assign(p.profile, { x: 5, y: 320 });
  out.length = 0;
  update(true);
  update(false);
  assert.equal(out.length, 1);
  p.profile.x = PIXELS / 2;
  mob.x = PIXELS - 32;
  update(true);
  assert.equal(out.length, 1);
  p.profile.x = 5;
  update(false);
  assert.equal(out.length, 2);
  assert.equal(JSON.parse(out[1].split('\n')[1]).x, mob.x);
});

test('workerd: same-origin browser and APK share a signed world, including locked worlds', async (t) => {
  const mf = runtime();
  t.after(() => mf.dispose());
  const browser = {
    Upgrade: 'websocket',
    Origin: 'https://example.test',
    'Sec-WebSocket-Protocol':
      'hinterlands.cloud4, password.' +
      Buffer.from('private').toString('base64url'),
  };
  for (const invalid of [
    { Origin: 'https://other.test' },
    { Origin: '' },
    { 'Sec-WebSocket-Protocol': 'hinterlands.cloud4' },
    { 'Sec-WebSocket-Protocol': 'hinterlands.cloud4, password.wrong' },
  ]) {
    const response = await mf.dispatchFetch(endpoint, {
      headers: { ...browser, ...invalid },
    });
    assert.equal(response.status, 403);
  }
  const pc = await open(mf, endpoint, browser);
  assert.equal(
    (await (await mf.dispatchFetch('https://example.test/health')).json())
      .online,
    0,
  );
  pc.send('Login', response(pair(), 'Browser', pc.nonce));
  await pc.wait('Finished');
  const apk = await login(mf, pair(), 'Android');
  assert.equal((await apk.wait('PlayerInitial')).name, 'Browser');
  assert.equal((await pc.wait('PlayerInitial')).name, 'Android');
  pc.socket.close();
  apk.socket.close();
});

test('workerd: wipes require their own secret, not the join or restart token', async (t) => {
  const secret = 'test-secret-'.repeat(4);
  for (const [bindings, reason] of [
    [{ RESTART_TOKEN: secret }, 'no WIPE_TOKEN'],
    [{ WIPE_TOKEN: 'short' }, '32–256 printable ASCII'],
    [{ WIPE_TOKEN: secret, RESTART_TOKEN: secret }, 'matches RESTART_TOKEN'],
    [
      { WIPE_TOKEN: secret, WORLD_PASSWORD: secret },
      'different from the world password',
    ],
  ]) {
    const mf = runtime(false, bindings);
    t.after(() => mf.dispose());
    const page = await (
      await mf.dispatchFetch('https://example.test/admin')
    ).text();
    assert.ok(
      page.includes(reason) && page.includes('Production runtime secret'),
    );
    assert.ok(!page.includes(secret) && !page.includes('<form id="wipe"'));
    const res = await mf.dispatchFetch(
      'https://example.test/admin/wipe?world=classic',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + secret,
          'X-Confirm-Wipe': 'WIPE cloud',
        },
      },
    );
    assert.equal(res.status, 404);
  }
});

test(
  'workerd: host wipe resets only the confirmed world, even with active and pending clients',
  { timeout: 15000 },
  async (t) => {
    const wipe = 'wipe-test-only-'.repeat(3),
      restart = 'restart-test-only-'.repeat(3);
    const mf = runtime(false, { WIPE_TOKEN: wipe, RESTART_TOKEN: restart });
    t.after(() => mf.dispose());
    const url = 'https://example.test/admin';
    const page = await (await mf.dispatchFetch(url)).text();
    assert.ok(
      page.includes('<details open>') &&
        page.includes('<form id="wipe"') &&
        page.includes('Wipe token<input') &&
        !page.includes('<select') &&
        !page.includes('legacy') &&
        !page.includes(wipe) &&
        !page.includes(restart),
    );
    new Function(page.match(/<script[^>]*>([^]*?)<\/script>/)[1]);
    const reset = (secret, world = 'classic', confirmation = 'WIPE cloud') =>
      mf.dispatchFetch(url + '/wipe?world=' + world, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + secret,
          'X-Confirm-Wipe': confirmation,
        },
      });
    const key = pair(),
      classic = await login(mf, key, 'Miner'),
      pending = await open(mf);
    const initial = await classic.wait('Bag');
    classic.send('BagAction', { op: 'delete', a: item(22), b: 3 });
    assert.equal(count(await classic.wait('Bag'), 22), 1);
    classic.send('PlayerUpdateUDP', { x: 270 * TILE + 16, y: 578 * TILE });
    classic.send('QuadOwnClaim', { x_pos: 6, y_pos: 13 });
    await classic.wait('OwnedQuadNetwork');
    assert.equal(
      (await mf.dispatchFetch(url + '/wipe?world=classic')).status,
      405,
    );
    assert.equal((await reset(restart)).status, 403);
    assert.equal((await reset('private')).status, 403);
    for (const [world, confirmation] of [
      ['legacy', 'WIPE cloud'],
      ['legacy', 'WIPE legacy'],
      ['other', 'WIPE other'],
      ['classic&world=legacy', 'WIPE cloud'],
      ['classic', 'classic'],
      ['classic', ''],
    ]) {
      assert.equal((await reset(wipe, world, confirmation)).status, 400);
    }
    const closed = Promise.all(
      [classic, pending].map(
        ({ socket }) =>
          new Promise((resolve) =>
            socket.addEventListener('close', (e) => resolve(e.code), {
              once: true,
            }),
          ),
      ),
    );
    const result = await reset(wipe);
    assert.equal(result.status, 200);
    const info = await result.json();
    assert.ok(Object.hasOwn(seeds, info.seed));
    assert.deepEqual(info, {
      seed: info.seed,
      world: 'classic',
      disconnected: 1,
      wiped: true,
    });
    assert.deepEqual(await closed, [4011, 4011]);
    const fresh = await login(mf, key, 'Miner');
    assert.deepEqual(
      await fresh.wait('PlayerPosInitial'),
      seeds[info.seed].spawn,
    );
    assert.deepEqual(await fresh.wait('Bag'), initial);
    assert.ok(!fresh.messages.some(([kind]) => kind === 'OwnedQuadNetwork'));
    fresh.socket.close();
  },
);

test('Swordmaster: only successful purchases consume stock; every model is independent and permanent', async (t) => {
  const { world, p, reload } = await localGame(t);
  const npc = world.life.villagers().find((n) => n.id === -126);
  Object.assign(p.profile, { x: npc.x, y: npc.y });
  const buy = (n) => p.bag.command({ op: 'buy', a: item(n), b: 1 });
  assert.equal(buy(163), false);
  p.bag.change((s) => {
    s.money = 200000;
    return true;
  });
  const old = p.bag.state;
  const full = structuredClone(old);
  while (full.slots.length < 100) full.slots.push([item(1), 999]);
  p.bag.state = full;
  assert.equal(buy(163), false);
  p.bag.state = old;
  npc.x += 1000;
  assert.equal(buy(163), false);
  npc.x -= 1000;
  assert.equal(world.soldSwords, 0);
  for (const n of [
    ...Array.from({ length: 13 }, (_, i) => 163 + i),
    212,
    213,
  ]) {
    const gold = p.bag.state.money;
    assert.equal(buy(n), true);
    assert.equal(buy(n), false);
    assert.equal(p.bag.state.money, gold - 10000);
    assert.equal(p.bag.has(item(n)), true);
  }
  assert.equal(world.soldSwords, 32767);
  assert.ok(p.bag.command({ op: 'sell', a: item(163), b: 1 }));
  assert.equal(buy(163), false);
  assert.ok(p.bag.spend(item(212)));
  assert.equal(buy(212), false);
  assert.equal(reload().soldSwords, 32767);
});

test('Swordmaster upgrade accounts for existing items in saved bags and chests', async (t) => {
  const { world, p, reload } = await localGame(t);
  p.bag.exchange(
    [],
    [
      [item(163), 2],
      [item(175), 1],
      [item(51), 1],
    ],
  );
  world.sql.exec(
    'INSERT INTO fixtures(contents) VALUES(?)',
    JSON.stringify([[item(213), 1]]),
  );
  world.sql.exec('DROP TABLE sword_stock');
  assert.equal(reload().soldSwords, 1 | (1 << 12) | (1 << 14));
});

test('workerd: one Swordmaster copy across concurrent buyers, restart and wipe', async (t) => {
  const restart = 'restart-swords-test-'.repeat(2),
    wipe = 'wipe-swords-test-'.repeat(2);
  const mf = runtime(true, { RESTART_TOKEN: restart, WIPE_TOKEN: wipe });
  t.after(() => mf.dispose());
  const host = async (action) => {
    const reset = action === 'wipe';
    const r = await mf.dispatchFetch(
      'https://example.test/admin/' + action + '?world=classic',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + (reset ? wipe : restart),
          [reset ? 'X-Confirm-Wipe' : 'X-Confirm-Restart']: reset
            ? 'WIPE cloud'
            : 'classic',
        },
      },
    );
    assert.equal(r.status, 200);
  };
  const enter = async (name) => {
    const c = await open(mf, endpoint, {
      Upgrade: 'websocket',
      'X-World-Password': 'private',
      'X-Hinterlands-Protocol': '4',
      'X-Hinterlands-Balance': '1',
    });
    c.send('Login', response(pair(), name, c.nonce));
    await c.wait('Finished');
    const shop = await c.wait('NPCInitial', (m) => m.id === -126);
    c.send('PlayerUpdateUDP', { x: shop.x, y: shop.y });
    // Sell test supplies at the vendor for enough gold to buy one sword.
    for (let i = 0; i < 4; i++)
      c.send('BagAction', { op: 'sell', a: item(180), b: 1 });
    await c.wait('Bag', (b) => b.money === 18000);
    c.messages.length = 0;
    return c;
  };
  const a = await enter('BuyerA'),
    b = await enter('BuyerB');
  const buy = (c) => c.send('BagAction', { op: 'buy', a: item(163), b: 1 });
  buy(a);
  buy(b);
  await barrier(a, b);
  await barrier(b, a);
  const bags = [a, b].map(
    (c) => c.messages.filter(([k]) => k === 'Bag').at(-1)[1],
  );
  assert.deepEqual(bags.map((b) => count(b, 163)).sort(), [0, 1]);
  assert.equal(
    bags.reduce((sum, b) => sum + b.money, 0),
    26000,
  );
  assert.ok(bags.every((b) => b.soldSwords === 1));
  await host('restart');
  const late = await enter('Late');
  buy(late);
  await late.wait('NetText2', (m) => m.text.includes('Sold out'));
  assert.equal(
    (await late.wait('Bag', (b) => b.soldSwords === 1)).money,
    18000,
  );
  await host('wipe');
  const fresh = await enter('Fresh');
  buy(fresh);
  assert.equal(
    (await fresh.wait('Bag', (b) => count(b, 163) === 1)).money,
    8000,
  );
  fresh.socket.close();
});

test('legacy sword hits scale once; updated clients and Swordmaster hits pass through', async (t) => {
  const { world, p, send } = await localGame(t);
  const [fish] = world.life.fish.values();
  Object.assign(p.profile, { x: fish.x, y: fish.y });
  const hit = (damage) =>
    send('MobDamage', { id: fish.id_byte, type: 2, damage });
  p.bag.state.gear[10] = p.bag.state.gear[27] = item(51);
  hit(67);
  assert.equal(fish.stateHealth, 167);
  p.balanced = true;
  hit(33);
  assert.equal(fish.stateHealth, 134);
  p.balanced = false;
  p.bag.state.gear[10] = p.bag.state.gear[27] = item(163);
  hit(67);
  assert.equal(fish.stateHealth, 67);
});

test('wipe seeds rotate distinct vanilla maps, preserving the chosen base across cold loads', async (t) => {
  const { world, reload } = await localGame(t);
  const { sql } = world;
  assert.equal(world.terrain.seed, 'main');
  const seen = new Set();
  const profiles = new Set();
  let previous = world.terrain;
  for (let i = 0; i < Object.keys(seeds).length; i++) {
    rollSeed(sql);
    const terrain = reload().terrain;
    assert.ok(!seen.has(terrain.seed));
    seen.add(terrain.seed);
    profiles.add(
      Array.from({ length: SIDE }, (_, x) => terrain.surface(x)).join(','),
    );
    assert.notDeepEqual(terrain.layers, previous.layers);
    assert.notDeepEqual(terrain.trees, previous.trees);
    const { x, y } = terrain.spawn;
    for (let col = Math.floor(x / TILE); col * TILE < x + 48; col++)
      assert.ok(terrain.surface(col) * TILE <= y);
    previous = terrain;
  }
  assert.equal(profiles.size, seen.size);
  rollSeed(sql);
  const fresh = reload().terrain;
  assert.notEqual(fresh.seed, previous.seed);
  fresh.set(0, 690, true, -125);
  const cold = reload().terrain;
  assert.equal(cold.seed, fresh.seed);
  assert.deepEqual(cold.layers, fresh.layers);
  assert.deepEqual(cold.spawn, fresh.spawn);
  assert.deepEqual(cold.trees, fresh.trees);
  assert.equal(cold.get(0, 690, true), -125);
});

test('Chris sells repeatable 15-round pistol packs for 30 gold with single-round resale', async (t) => {
  const { world, p, send, out } = await localGame(t);
  const chris = world.life.villagers().find((n) => n.id === -128);
  Object.assign(p.profile, { x: chris.x, y: chris.y });
  const trade = (op = 'buy', b = 15) => {
    send('BagAction', { op, a: item(130), b });
    const bag = JSON.parse(out.at(-1).split('\n')[1]);
    return [count(bag, 130), bag.money];
  };
  // The test player starts with 20 rounds, no gold.
  p.bag.pickup(item(160), 29);
  assert.deepEqual(trade(), [20, 29]);
  p.bag.pickup(item(160), 61);
  chris.x += 1000;
  assert.deepEqual(trade(), [20, 90]);
  chris.x -= 1000;
  assert.deepEqual(trade(), [35, 60]);
  assert.deepEqual(trade('sell', 1), [34, 61]);
  assert.deepEqual(trade('buy', 999), [49, 31]);
  assert.deepEqual(trade(), [64, 1]);
  assert.deepEqual(trade(), [64, 1]);
  // No space for the whole pack: don't charge or grant partial ammo.
  p.bag.change((s) => {
    s.money = 30;
    s.slots.find(([id]) => id === item(130))[1] = 990;
    while (s.slots.length < 100) s.slots.push([item(1), 999]);
    return true;
  });
  assert.deepEqual(trade(), [990, 30]);
});
