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
const peers = [1, 2].map((id) => {
  const p = world.connect({
    send: (msg) => {
      if (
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
  for (const frame of frames) {
    const p = peers[id - 1];
    world.receive(p, frame);
    if (frame.startsWith('Login\n') && p.bag)
      p.bag.exchange([], [[-32768 + 118, 1]]);
  }
  console.log(JSON.stringify(messages.splice(0)));
}
db.close();
