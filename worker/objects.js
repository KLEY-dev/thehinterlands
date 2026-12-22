import { TILE, chunkId, wrap } from './terrain.js';
// Signed item IDs in the 0.449 asset table. Empty slots are 'nothing', count 1.
export const NOTHING = -32768;
export const item = (offset) => NOTHING + offset;
export const validItem = (n) =>
  Number.isInteger(n) && n > NOTHING && n <= item(213);
const fixtures = new Set(
  [
    19, 20, 57, 58, 59, 60, 100, 101, 102, 103, 131, 182, 183, 184, 185, 187,
    194, 195, 196, 197, 198, 199, 200, 201, 202, 203, 204, 205, 206, 207,
  ].map(item),
);
export const beds = new Set([59, 100, 101, 102, 103].map(item));
const CHEST = item(60),
  DOOR = item(20),
  SIGN = item(187);
const slot = (n) => Number.isInteger(n) && n >= 0 && n < 40;
export const stackSize = (n) => Number.isInteger(n) && n > 0 && n <= 999;
const blank = () => [NOTHING, 1];
const compact = (slots) => {
  const kept = slots.filter(([id]) => id !== NOTHING);
  while (kept.length < 40) kept.push(blank());
  return kept;
};
// Mirror InventoryItems.InsertIntoItems/MoveItem: merge first, otherwise
// insert (shift right rather than swap); removals compress the remaining slots.
function insert(slots, pos, id, count) {
  if (!slot(pos) || !validItem(id) || !stackSize(count)) return false;
  const match = slots.find(([type, n]) => type === id && n + count <= 999);
  if (match) match[1] += count;
  else if (slots[pos][0] === NOTHING) slots[pos] = [id, count];
  else if (slots[39][0] === NOTHING) {
    slots.pop();
    slots.splice(pos, 0, [id, count]);
  } else return false;
  return true;
}
export function changeSlots(slots, kind, d) {
  const {
    item_num: id,
    item_count: count,
    chest_pos: pos,
    src_pos: src,
    dest_pos: dest,
  } = d;
  switch (kind) {
    case 'ChestAddItem':
      return insert(slots, pos, id, count) ? slots : null;
    case 'ChestRemoveAll':
      return Array.from({ length: 40 }, blank);
    case 'ChestRemoveItem':
      if (!slot(pos) || slots[pos][0] === NOTHING) return null;
      slots[pos] = blank();
      return compact(slots);
    case 'ChestRemoveItemCount': {
      if (!validItem(id) || !stackSize(count)) return null;
      let left = count;
      for (const s of slots)
        if (s[0] === id) {
          const take = Math.min(s[1], left);
          left -= take;
          s[1] -= take;
          if (!s[1]) s[0] = NOTHING;
          if (!left) return compact(slots);
        }
      return null;
    }
    case 'ChestMoveItem': {
      if (!slot(src) || !slot(dest) || slots[src][0] === NOTHING) return null;
      const moved = slots[src];
      slots[src] = blank();
      slots = compact(slots);
      return insert(slots, dest, ...moved) ? slots : null;
    }
  }
}

const chunkAt = (x, y) => chunkId(Math.floor(x / TILE), Math.floor(y / TILE));
export class ObjectsInWorld {
  constructor(world) {
    this.world = world;
    this.sql = world.sql;
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS fixtures(id INTEGER PRIMARY KEY AUTOINCREMENT,chunk INTEGER,x INTEGER,y INTEGER,type INTEGER,dir INTEGER,contents TEXT,opened INTEGER DEFAULT 0,label TEXT, UNIQUE(x,y))',
    );
    this.sql.exec(
      'CREATE INDEX IF NOT EXISTS fixtures_chunk ON fixtures(chunk)',
    );
  }
  stream(p, chunk) {
    for (const { id, x, y, type, dir, opened, label } of this.sql.exec(
      'SELECT * FROM fixtures WHERE chunk=?',
      chunk,
    )) {
      p.send('ItemPlaceInWorld', { id, x, y, type, dir: !!dir });
      if (opened) p.send('DoorInteract', { id, open: true, dir: !!dir });
      if (label) p.send('SignText', { sign_id: id, text: label });
    }
  }
  canUse(p, { type, x, y }, contents = false) {
    const w = this.world;
    if (type !== CHEST) return w.canUse(p, x, y);
    // PlayerUpdateUDP and ItemPlaceInWorld carry bottom-left pixels. The
    // standing player is 1.5 tiles wide. Use the midpoint between the feet,
    // never just a sprite edge overlapping the chest through a wall.
    const onChest =
      contents &&
      wrap(p.profile.x + 0.75 * TILE - x) < 2 * TILE &&
      p.profile.y >= y &&
      p.profile.y < y + 2 * TILE;
    // Recheck all four tiles for every transfer and outgoing update. The
    // exception never permits building, breaking or using unloaded chunks.
    for (const tx of [x, x + TILE])
      for (const ty of [y, y + TILE])
        if (!(onChest ? w.canReach(p, tx, ty) : w.canUse(p, tx, ty)))
          return false;
    return true;
  }
  receive(p, kind, d) {
    const w = this.world;
    if (kind === 'ItemPlaceInWorld') {
      const { x, y, type } = d,
        dir = !!d.dir;
      if (!fixtures.has(type) || !this.canUse(p, d)) return;
      if (!p.bag.has(type)) return;
      const chunk = chunkAt(x, y);
      const [row] = this.sql.exec(
        'INSERT OR IGNORE INTO fixtures(chunk,x,y,type,dir,contents) VALUES(?,?,?,?,?,?) RETURNING id',
        chunk,
        x,
        y,
        type,
        +dir,
        type === CHEST
          ? JSON.stringify(Array.from({ length: 40 }, blank))
          : null,
      );
      if (row && p.bag.spend(type))
        w.broadcast(kind, { x, y, type, dir, id: row.id }, null, chunk);
      return;
    }
    const id = d.id ?? d.chest_id ?? d.sign_id;
    if (!Number.isSafeInteger(id)) return;
    if (kind === 'ChestDoneUsing') {
      if (p.chest === id) p.chest = null;
      return;
    }
    const [row] = this.sql.exec('SELECT * FROM fixtures WHERE id=?', id);
    const contents = kind.startsWith('Chest') && d.chest_id === id;
    if (!row || !this.canUse(p, row, contents)) {
      if (contents && p.chest === id) p.chest = null;
      if (kind === 'ChestRequestItems' && row?.type === CHEST)
        p.notice('Stand directly on the chest to open it in a protected quad.');
      return;
    }
    const { type, chunk, x, y } = row;
    if (kind === 'WorldItemRemove') {
      if (
        type === CHEST &&
        JSON.parse(row.contents).some(([n]) => n !== NOTHING)
      )
        return p.notice('Empty this chest first.');
      for (const other of w.online) if (other.chest === id) other.chest = null;
      this.sql.exec('DELETE FROM fixtures WHERE id=?', id);
      if (beds.has(type)) {
        this.sql.exec('DELETE FROM beds WHERE bed=?', id);
        for (const other of w.online)
          if (other.bed === id) {
            other.bed = null;
            if (other.respawn) {
              other.respawn = w.spawn;
              w.save(other);
            }
            other.send('PlayerPosInitial', w.spawn);
          }
      }
      w.broadcast(kind, { id }, null, chunk);
      w.life.scatter(x, y, type);
      return;
    }
    if (kind === 'DoorInteract' && type === DOOR) {
      this.sql.exec(
        'UPDATE fixtures SET opened=1-opened,dir=? WHERE id=?',
        +!!d.dir,
        id,
      );
      w.broadcast(kind, { id, open: !row.opened, dir: !!d.dir }, null, chunk);
      return;
    }
    if (
      kind === 'SignText' &&
      type === SIGN &&
      typeof d.text === 'string' &&
      d.text.length <= 365
    ) {
      this.sql.exec('UPDATE fixtures SET label=? WHERE id=?', d.text, id);
      w.broadcast(kind, { sign_id: id, text: d.text }, null, chunk);
      return;
    }
    if (type !== CHEST || d.chest_id !== id) return;
    const slots = JSON.parse(row.contents);
    if (kind === 'ChestRequestItems') {
      p.chest = id;
      return p.send('ChestSendItems', {
        chest_id: id,
        item_nums: slots.map((s) => s[0]),
        item_count: slots.map((s) => s[1]),
      });
    }
    if (p.chest !== id) return;
    const changed = changeSlots(structuredClone(slots), kind, d);
    let accepted = !!changed;
    if (accepted)
      switch (kind) {
        case 'ChestAddItem':
          accepted = p.bag.spend(d.item_num, d.item_count);
          break;
        case 'ChestRemoveAll':
          accepted = p.bag.exchange(
            [],
            slots.filter(([id]) => id !== NOTHING),
          );
          break;
        case 'ChestRemoveItem':
          accepted = p.bag.exchange([], [slots[d.chest_pos]]);
          break;
        case 'ChestRemoveItemCount':
          accepted = p.bag.exchange([], [[d.item_num, d.item_count]]);
          break;
      }
    if (!accepted)
      return this.receive(p, 'ChestRequestItems', { chest_id: id });
    this.sql.exec(
      'UPDATE fixtures SET contents=? WHERE id=?',
      JSON.stringify(changed),
      id,
    );
    // Only the sender has already applied the operation locally.
    const packet = { chest_id: id };
    if (kind === 'ChestAddItem' || kind === 'ChestRemoveItemCount')
      Object.assign(packet, { item_num: d.item_num, item_count: d.item_count });
    if (kind === 'ChestAddItem' || kind === 'ChestRemoveItem')
      packet.chest_pos = d.chest_pos;
    if (kind === 'ChestMoveItem')
      Object.assign(packet, { src_pos: d.src_pos, dest_pos: d.dest_pos });
    for (const other of w.online)
      if (other !== p && other.chest === id && this.canUse(other, row, true))
        other.send(kind, packet);
  }
}
