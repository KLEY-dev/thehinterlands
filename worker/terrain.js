import { frame } from './wire.js';
import { inflateSync } from 'node:zlib';
import { Buffer } from 'node:buffer';
import snapshot from './vanilla.js';
import seeds from './seeds.js';
import * as old from './legacy.js';
// 0.449 uses 32 px tiles and a 22528 px square recursively split into 16x16 leaves.
export const TILE = 32,
  SIDE = 704,
  LEAF = 44,
  PIXELS = SIDE * TILE,
  AIR = -128;

// Signed tile and item offsets from assets/data/bin/tiles.bin.
const drops = [
  0, 1, 1, 2, 13, 14, 15, 22, 3, 4, 5, 6, 7, 52, 53, 54, 55, 56, 90, 91, 92, 93,
  94, 95, 96, 97, 98, 99, 0, 0, 124, 125, 126, 127, 128, 21, 186,
];
export function drop(type) {
  const item = drops[type - AIR];
  return item ? item - 32768 : null;
}
export const chunkId = (x, y) =>
  Math.floor(x / LEAF) + 16 * Math.floor(y / LEAF);

// Keep the seed and shuffle bag across restarts. A pre-upgrade world has
// no row and must keep its original base until the first confirmed wipe.
export function rollSeed(sql) {
  const [previous] = sql.exec(
    'SELECT seed, remaining FROM world_seed WHERE id=1',
  );
  let remaining = previous ? JSON.parse(previous.remaining) : [];
  if (!remaining.length) remaining = Object.keys(seeds);
  const choices = remaining.filter((name) => name !== previous?.seed);
  const next = choices[Math.floor(Math.random() * choices.length)];
  sql.exec(
    'INSERT OR REPLACE INTO world_seed VALUES(1,?,?)',
    next,
    JSON.stringify(remaining.filter((name) => name !== next)),
  );
}

// Both layers are x-major, exactly like BiomeCreator.tiles[x][y]. Keep
// decompressed bytes on the terrain instance, never across different seeds.
function decode(map) {
  const data = inflateSync(Buffer.from(map.layers, 'base64'));
  if (data.length !== 2 * SIDE * SIDE) throw Error('Invalid world snapshot');
  return new Int8Array(data.buffer, data.byteOffset, data.length);
}
export const wrap = (x, width = PIXELS) =>
  x >= 0 && x < width ? x : ((x % width) + width) % width;
export const deltaX = (x, origin) => wrap(x - origin + PIXELS / 2) - PIXELS / 2;
export const distance = (a, b) => Math.hypot(deltaX(a.x, b.x), a.y - b.y);
export const spawn = snapshot.spawn;
export const WATER = -100,
  LAVA = -99,
  DIRT = -127,
  GRASS = -126;
export class Terrain {
  constructor(sql, legacy = false) {
    this.legacy = legacy;
    sql.exec(
      'CREATE TABLE IF NOT EXISTS world_seed(id INTEGER PRIMARY KEY, seed TEXT NOT NULL, remaining TEXT NOT NULL)',
    );
    const [row] = sql.exec('SELECT seed FROM world_seed WHERE id=1');
    this.seed = row?.seed ?? 'main';
    const map = this.seed === 'main' ? snapshot : seeds[this.seed];
    if (!map) throw Error('Missing saved world seed');
    this.layers = legacy ? null : decode(map);
    this.spawn = legacy ? old.spawn : map.spawn;
    this.trees = legacy ? null : map.trees;
    this.heights = new Int16Array(SIDE);
    this.sql = sql;
    this.chunks = new Map();
    this.encoded = new Map();
    sql.exec(
      'CREATE TABLE IF NOT EXISTS tiles (chunk INTEGER, cell INTEGER, material INTEGER, PRIMARY KEY(chunk,cell))',
    );
  }
  surface(x) {
    x = wrap(x, SIDE);
    if (this.legacy) return old.surface(x);
    if (!this.heights[x]) {
      const start = SIDE * SIDE + x * SIDE;
      let y = SIDE;
      while (y > 0 && this.layers[start + y - 1] === AIR) y--;
      this.heights[x] = y;
    }
    return this.heights[x];
  }
  chunk(id) {
    if (this.chunks.has(id)) return this.chunks.get(id);
    const data = new Int8Array(LEAF * LEAF * 2);
    const layers = this.layers;
    for (let x = 0; x < LEAF; x++) {
      const tx = (id % 16) * LEAF + x,
        top = this.legacy ? old.surface(tx) : 0;
      for (let y = 0; y < LEAF; y++) {
        const ty = (id >> 4) * LEAF + y,
          i = (x + y * LEAF) * 2;
        if (this.legacy) {
          data[i] = old.generated(tx, ty, false, top);
          data[i + 1] = old.generated(tx, ty, true, top);
        } else {
          const pos = tx * SIDE + ty;
          data[i] = layers[pos];
          data[i + 1] = layers[SIDE * SIDE + pos];
        }
      }
    }
    for (const { cell, material } of this.sql.exec(
      'SELECT cell,material FROM tiles WHERE chunk=?',
      id,
    ))
      data[cell] = material;
    this.chunks.set(id, data);
    return data;
  }
  get(x, y, fg) {
    x = wrap(x, SIDE);
    return this.chunk(chunkId(x, y))[
      2 * ((x % LEAF) + (y % LEAF) * LEAF) + Number(fg)
    ];
  }
  set(x, y, fg, value) {
    x = wrap(x, SIDE);
    const id = chunkId(x, y),
      cell = 2 * ((x % LEAF) + (y % LEAF) * LEAF) + Number(fg);
    this.sql.exec(
      'INSERT OR REPLACE INTO tiles VALUES (?,?,?)',
      id,
      cell,
      value,
    );
    this.chunk(id)[cell] = value;
    this.encoded.delete(id);
  }
  packets(id) {
    if (this.encoded.has(id)) return this.encoded.get(id);
    const packets = [];
    for (const fg of [false, true]) {
      const rects = this.rectangles(id, fg);
      for (let i = 0; i < Math.max(1, rects.length); i += 128)
        packets.push(
          frame('QuadWithRects', {
            quad_min_x: id % 16,
            quad_min_y: id >> 4,
            is_fg: fg,
            last_for_quad: fg && i + 128 >= rects.length,
            rectangles: rects.slice(i, i + 128),
          }),
        );
    }
    if (this.encoded.size >= 32)
      this.encoded.delete(this.encoded.keys().next().value);
    this.encoded.set(id, packets);
    return packets;
  }
  // Merge identical horizontal runs vertically, never across a leaf boundary.
  rectangles(id, fg) {
    const data = this.chunk(id),
      result = [];
    let previous = new Map();
    for (let y = 0; y < LEAF; y++) {
      const row = new Map();
      for (let x = 0; x < LEAF;) {
        const start = x,
          mat = data[2 * (y * LEAF + x) + Number(fg)];
        do {
          x++;
        } while (
          mat !== -126 &&
          x < LEAF &&
          data[2 * (y * LEAF + x) + Number(fg)] === mat
        );
        if (mat === AIR) continue;
        const key = `${start}:${x}:${mat}`;
        let rect = previous.get(key);
        if (rect) rect.height += TILE;
        else {
          rect = {
            x: ((id % 16) * LEAF + start) * TILE,
            y: ((id >> 4) * LEAF + y) * TILE,
            width: (x - start) * TILE,
            height: TILE,
            material_type: mat,
          };
          result.push(rect);
        }
        row.set(key, rect);
      }
      previous = row;
    }
    return result;
  }
}
