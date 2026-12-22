// Run a packet emitted by the game's LibGDX serializer through the very same
// auth and map code as the Worker; send the results back to the JVM decoder.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { World, frame } from '../../worker/world.js';
const db = new DatabaseSync(':memory:');
const world = new World({
  exec: (query, ...args) => db.prepare(query).all(...args),
});
const messages = [];
const session = world.connect({ send: (msg) => messages.push(msg) });
session.nonce = Buffer.from(Array.from({ length: 32 }, (_, i) => i - 16));
world.receive(session, readFileSync(0, 'utf8'));
world.receive(session, frame('QuadOwnClaim', { x_pos: 3, y_pos: 4 }));
world.receive(
  session,
  frame('ItemPlaceInWorld', { x: 11264, y: 11264, type: -32708, dir: false }),
);
world.receive(session, frame('ChestRequestItems', { chest_id: 1 }));
world.receive(session, frame('TreeRemove', { x_tile: 357, y_tile: 352 }));
world.tick();
process.stdout.write(JSON.stringify(messages));
db.close();
