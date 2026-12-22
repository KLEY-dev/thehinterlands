import { AIR, TILE, SIDE, LEAF, chunkId, wrap } from './terrain.js';
import { item } from './objects.js';

// Tree types in 0.449: poplar, cherry, walnut, tomato, turmeric, tulip, cactus.
const seeds = [17, 16, 18, 86, 83, 81, 114],
  fruit = [71, 70, 72, 85, 83, 82, 113];
const xy = (x, y) => y * SIDE + x;
const growth = 60000;
function plant(x_tile, y_tile, type, mature) {
  const height_max = type < 3 ? 6 + (x_tile % 6) : type === 6 ? 4 : 2;
  return {
    x_tile,
    y_tile,
    type,
    height_tiles: mature ? height_max : 2,
    height_max,
    age: mature ? 8 : 0,
    fruit_num: mature ? 1 + (x_tile % 2) : 0,
    fruit_age: 0,
  };
}
export class Plants {
  constructor(world) {
    this.world = world;
    this.sql = world.sql;
    this.trees = new Map();
    this.grass = new Map();
    this.next = 0;
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS vegetation(pos INTEGER PRIMARY KEY, tree TEXT, updated INTEGER)',
    );
    // Persist pending regrowth so a disconnect between hits or an isolate
    // restart does not permanently prevent grass growing back.
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS grass(pos INTEGER PRIMARY KEY, due INTEGER)',
    );
    for (const { pos, due } of this.sql.exec('SELECT * FROM grass'))
      this.grass.set(pos, due);
    if (world.terrain.trees) {
      const updated = Date.now();
      for (const [
        x_tile,
        y_tile,
        type,
        height_tiles,
        height_max,
        age,
        fruit_num,
        fruit_age,
      ] of world.terrain.trees) {
        this.trees.set(xy(x_tile, y_tile), {
          x_tile,
          y_tile,
          type,
          height_tiles,
          height_max,
          age,
          fruit_num,
          fruit_age,
          updated,
        });
      }
    } else
      for (let x = 4; x < SIDE - 3; x++) {
        const y = world.terrain.surface(x);
        if (x % 7 !== 0 && x % 7 !== 3) continue;
        if (
          Math.abs(x - 352) < 3 ||
          world.terrain.get(x, y - 1, true) !== -126 ||
          world.terrain.get(x, y, true) !== AIR
        )
          continue;
        this.trees.set(
          xy(x, y),
          plant(x, y, (x % 7 === 0 ? 0 : 3) + (x % 3), true),
        );
      }
    // A null row marks a felled natural tree. Only changed plants need storage.
    for (const { pos, tree, updated } of this.sql.exec(
      'SELECT * FROM vegetation',
    )) {
      if (!tree) this.trees.delete(pos);
      else this.trees.set(pos, { ...JSON.parse(tree), updated });
    }
    this.grow(Date.now());
  }
  save(pos, t, now = Date.now()) {
    this.sql.exec(
      'INSERT OR REPLACE INTO vegetation VALUES(?,?,?)',
      pos,
      t ? JSON.stringify(t) : null,
      now,
    );
    if (t) {
      t.updated = now;
      this.trees.set(pos, t);
    } else this.trees.delete(pos);
  }
  packet({ updated, ...tree }) {
    return tree;
  }
  stream(p, id) {
    for (const t of this.trees.values())
      if (chunkId(t.x_tile, t.y_tile) === id)
        p.send('TreeNetwork', this.packet(t));
  }
  receive(p, kind, { x_tile: x, y_tile: y, type }) {
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      y < 1 ||
      !this.world.canUse(p, x * TILE, y * TILE)
    )
      return;
    x = wrap(x, SIDE);
    const pos = xy(x, y),
      t = this.trees.get(pos),
      chunk = chunkId(x, y);
    const ground = this.world.terrain.get(x, y - 1, true);
    if (kind === 'TreeAdd') {
      if (
        t ||
        !Number.isInteger(type) ||
        type < 0 ||
        type > 6 ||
        ![-127, -126, -112].includes(ground) ||
        this.world.terrain.get(x, y, true) !== AIR
      )
        return;
      if (!p.bag.spend(item(seeds[type]))) return;
      const sapling = plant(x, y, type, false);
      this.save(pos, sapling);
      this.world.broadcast('TreeNetwork', this.packet(sapling), null, chunk);
    } else if (t) {
      if (kind === 'TreeRemove') this.cut(t);
      else if (t.fruit_num) {
        this.fruitDrops(t, false, this.world.life.treeBurst());
        t.fruit_num = 0;
        this.save(pos, t);
        this.update(t);
      }
    }
  }
  update({ x_tile, y_tile, height_tiles, fruit_num }) {
    this.world.broadcast(
      'TreeUpdate',
      { x_tile, y_tile, height_tiles, fruit_num },
      null,
      chunkId(x_tile, y_tile),
    );
  }
  fruitDrops({ x_tile, y_tile, height_tiles, type, fruit_num }, cut, launch) {
    const x = x_tile * TILE,
      y = (y_tile + height_tiles) * TILE;
    for (let i = 0; i < fruit_num; i++) {
      launch(x, y, item(fruit[type]));
      // Only cutting a tulip also gives the extra bulb per flower.
      if (cut && type === 5) launch(x, y, item(seeds[type]));
    }
  }
  cut(tree) {
    const { x_tile: x, y_tile: y, height_tiles, type, fruit_num } = tree;
    this.save(xy(x, y), null);
    this.world.broadcast(
      'TreeRemove',
      { x_tile: x, y_tile: y },
      null,
      chunkId(x, y),
    );
    // Tree.SetUpEverythingTreeGives and ServerGame.TreeRemove. Trunks
    // yield logs (craftable into boards); eating fruit supplies the seeds.
    const launch = this.world.life.treeBurst();
    if (type < 3) {
      const log = item([53, 52, 54][type]);
      for (let i = 1; i <= height_tiles; i++)
        launch(x * TILE, (y + i) * TILE, log);
    } else if (!fruit_num && (type === 3 || type === 5)) {
      launch(x * TILE, (y + 1) * TILE, item(seeds[type]));
    }
    this.fruitDrops(tree, true, launch);
  }
  at(x, y) {
    return this.trees.get(xy(x, y));
  }
  changed(x, y) {
    const terrain = this.world.terrain;
    if (terrain.get(x, y, true) === AIR && y < SIDE - 1) {
      const t = this.at(x, y + 1);
      if (t) this.cut(t);
    }
    // Exposed dirt near the surface can grass over after mining or building.
    for (const row of [y, y - 1])
      if (
        row >= terrain.surface(x) - 6 &&
        row < SIDE - 1 &&
        terrain.get(x, row, true) === -127 &&
        terrain.get(x, row + 1, true) === AIR
      ) {
        const pos = xy(x, row),
          due = Date.now() + growth;
        this.grass.set(pos, due);
        this.sql.exec('INSERT OR REPLACE INTO grass VALUES(?,?)', pos, due);
      }
  }
  grow(now) {
    if (now < this.next) return;
    this.next = now + 5000;
    for (const [pos, t] of this.trees) {
      if (!t.updated || now - t.updated < growth) continue;
      const steps = Math.floor((now - t.updated) / growth);
      const height = Math.min(t.height_max, t.height_tiles + steps);
      // Tree.FRUIT_MAX and FRUIT_MAX_PLANT. Generated trees can already
      // bear fruit before reaching their final height; do not discard it.
      const count =
        height === t.height_max
          ? Math.min(t.type < 3 ? 6 : 3, t.fruit_num + steps)
          : t.fruit_num;
      if (height === t.height_tiles && count === t.fruit_num) continue;
      t.height_tiles = height;
      t.fruit_num = count;
      t.age = Math.min(12, t.age + steps);
      this.save(pos, t, now);
      this.update(t);
    }
    for (const [pos, due] of this.grass) {
      if (now < due) continue;
      this.grass.delete(pos);
      this.sql.exec('DELETE FROM grass WHERE pos=?', pos);
      const x = pos % SIDE,
        y = Math.floor(pos / SIDE),
        terrain = this.world.terrain;
      if (
        terrain.get(x, y, true) !== -127 ||
        terrain.get(x, y + 1, true) !== AIR
      )
        continue;
      terrain.set(x, y, true, -126);
      this.world.broadcast(
        'TileSetTypeFG',
        { x: x * TILE + 16, y: y * TILE + 16, type: -126 },
        null,
        chunkId(x, y),
      );
    }
  }
}
