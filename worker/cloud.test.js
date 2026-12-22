import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { Miniflare } from 'miniflare';
import { frame } from './world.js';
import { spawn, TILE, AIR } from './terrain.js';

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

async function open(mf) {
  const res = await mf.dispatchFetch(endpoint, {
    headers: { Upgrade: 'websocket', 'X-World-Password': 'private' },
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
async function login(mf, key, name) {
  const session = await open(mf);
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
  assert.equal((await health.json()).online, 0);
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
  const claim = { x_pos: 8, y_pos: 7 };
  a.send('QuadOwnClaim', claim);
  const record = await b.wait('OwnedQuadNetwork');
  assert.equal(record.owner_name, 'Alpha');
  assert.notEqual(record.owner_device_hashkey, 'ignored');
  b.send('QuadOwnRelease', claim);
  await b.wait('NetText2', (p) => p.text.includes('Only the owner'));
  const tile = { x: spawn.x + 16, y: 351 * TILE + 16, type: AIR };
  b.send('TileSetTypeFG', tile);
  await b.wait('TileSetTypeFG', (p) => p.type === -126);
  a.send('TileSetTypeFG', tile);
  assert.deepEqual(
    await b.wait('TileSetTypeFG', (p) => p.type === AIR && p.y === tile.y),
    tile,
  );
  assert.equal((await a.wait('InventoryAdd')).item_type, -32767);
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
  let world = new World(sql);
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
    frame('TileSetTypeFG', { x: spawn.x + 16, y: 351 * TILE + 16, type: AIR }),
  );
  world.receive(
    p,
    frame('PlayerUpdateUDP', { x: spawn.x + 64, y: spawn.y, dir: 1 }),
  );
  world.leave(p);
  out.length = 0;
  world = new World(sql);
  const back = connect();
  assert.equal(back.profile.team, 2);
  assert.equal(back.leader, 2);
  assert.equal(back.profile.x, spawn.x + 64);
  assert.equal(world.claimAt(8, 7).owner, back.key);
  assert.equal(world.terrain.get(352, 351, true), AIR);
  assert.equal(world.terrain.get(353, 351, true), -126);
  assert.ok(out.some((msg) => msg.startsWith('OwnedQuadNetwork\n')));
});
