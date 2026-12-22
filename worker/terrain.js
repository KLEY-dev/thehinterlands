// 0.449 uses 32 px tiles and a 22528 px square recursively split into 16x16 leaves.
export const TILE = 32,
  SIDE = 704,
  LEAF = 44,
  PIXELS = SIDE * TILE,
  AIR = -128;
export const spawn = { x: 352 * TILE, y: 353 * TILE };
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

const pond = (x) => Math.abs((x % 116) - 58) <= 6;
export function surface(x) {
  if (Math.abs((x % 116) - 58) <= 8) return pond(x) ? 348 : 352;
  if (Math.abs(x - 352) < 15) return 352;
  return 352 + Math.round(6 * Math.sin((x - 352) / 14) + 2 * Math.sin(x / 5));
}

// A deterministic mining world; only player changes need disk storage.
function generated(x, y, fg, top) {
  const depth = top - y;
  if (pond(x) && fg && y >= top && y < 352) return -100;
  if (pond(x) && fg && depth > 0 && depth < 4) return -112;
  if (depth <= 0) {
    return AIR;
  }
  if (!fg) return depth < 4 ? AIR : -127;
  if (depth === 1) return -126;
  if (depth <= 9) return -127;
  if (depth > 16 && Math.sin(x * 0.16) + Math.cos(y * 0.21 + x * 0.07) > 1.62)
    return AIR;
  const vein = Math.imul((x >> 1) + 7919 * (y >> 1), 0x9e3779b1) >>> 0;
  if (vein % 43 === 0)
    return -120 + (vein % Math.min(5, 1 + Math.floor(depth / 28)));
  return -125;
}

export class Terrain {
  constructor(sql) {
    this.sql = sql;
    this.chunks = new Map();
    sql.exec(
      'CREATE TABLE IF NOT EXISTS tiles (chunk INTEGER, cell INTEGER, material INTEGER, PRIMARY KEY(chunk,cell))',
    );
  }
  chunk(id) {
    if (this.chunks.has(id)) return this.chunks.get(id);
    const data = new Int8Array(LEAF * LEAF * 2);
    for (let x = 0; x < LEAF; x++) {
      const tx = (id % 16) * LEAF + x,
        top = surface(tx);
      for (let y = 0; y < LEAF; y++) {
        const ty = (id >> 4) * LEAF + y,
          i = (x + y * LEAF) * 2;
        data[i] = generated(tx, ty, false, top);
        data[i + 1] = generated(tx, ty, true, top);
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
    return this.chunk(chunkId(x, y))[
      2 * ((x % LEAF) + (y % LEAF) * LEAF) + Number(fg)
    ];
  }
  set(x, y, fg, value) {
    const id = chunkId(x, y),
      cell = 2 * ((x % LEAF) + (y % LEAF) * LEAF) + Number(fg);
    this.sql.exec(
      'INSERT OR REPLACE INTO tiles VALUES (?,?,?)',
      id,
      cell,
      value,
    );
    this.chunk(id)[cell] = value;
  }
  // Merge identical horizontal runs vertically, never across a leaf boundary.
  rectangles(id, fg) {
    const data = this.chunk(id),
      result = [];
    let previous = new Map();
    for (let y = 0; y < LEAF; y++) {
      const row = new Map();
      for (let x = 0; x < LEAF; ) {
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
