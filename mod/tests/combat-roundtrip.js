// Two authenticated JVM clients exchange their actual serialized frames via
// the Worker world. Return only player interactions, not unrelated map data.
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { World } from '../../worker/world.js';
const db = new DatabaseSync(':memory:');
const world = new World({
  exec: (sql, ...args) => db.prepare(sql).all(...args),
});
const messages = [];
let tarTest = false;
const peers = [1, 2].map((id) => {
  const p = world.connect({
    send: (msg) => {
      if (
        (!tarTest &&
          id === 2 &&
          /^(Bag|PlayerPosInitial)\n/.test(msg) &&
          peers[1].dead) ||
        (tarTest &&
          id === 2 &&
          /^EnemyUpdate(TCP|UDP)\n/.test(msg) &&
          JSON.parse(msg.split('\n')[1]).id_entity === 42) ||
        /^(NetTextPM|Player(PVPDamage|Died|Stats|Pushed|TeamChange)|Projectile(Spawn|Remove))\n/.test(
          msg,
        )
      )
        messages.push([id, msg]);
    },
  });
  p.nonce = Buffer.alloc(32, id);
  return p;
});
for await (const line of createInterface({ input: process.stdin })) {
  const [id, frames] = JSON.parse(line);
  if (id === 0) {
    // A stationary, medium brown tar overlapping the second client.
    tarTest = true;
    const point = { x: 9000, y: 578 * 32 };
    Object.assign(peers[1].profile, point);
    peers[0].profile.x += 800;
    world.life.mobs.clear();
    world.life.mobs.set(42, {
      ...point,
      group: 'Enemy',
      id: 42,
      type: -32766,
      size: 2,
      state: 0,
      dir: 1,
      health: 200,
      vy: 0,
      hitAt: 0,
    });
    world.tick((world.life.last || Date.now()) + 50);
  }
  for (const frame of frames) {
    const p = peers[id - 1];
    world.receive(p, frame);
    if (frame.startsWith('MobDamage\n'))
      world.tick(world.life.mobs.get(42).hit.stepAt + 20);
    if (frame.startsWith('Login\n') && p.bag)
      p.bag.exchange([], [[-32768 + 118, 1]]);
  }
  console.log(JSON.stringify(messages.splice(0)));
}
db.close();
