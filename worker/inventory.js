import catalog from './catalog.js';
import { NOTHING, item, validItem, stackSize } from './objects.js';
import { distance } from './terrain.js';

// Slot numbers match PlayerNew.ARMOR_*; 27 is the active item, not a second copy.
const visible = {
  0: 'head',
  1: 'neck',
  2: 'chest',
  3: 'shoulders',
  4: 'hands',
  5: 'waist',
  6: 'legs',
  7: 'feet',
  10: 'mainhand',
  11: 'offhand',
  26: 'back',
};
// Item.armor_equip_spot uses a different numbering from PlayerNew.
const spots = {
  0: 2,
  1: 6,
  2: 0,
  3: 4,
  4: 5,
  5: 7,
  6: 1,
  7: 3,
  8: 8,
  9: 8,
  26: 9,
};
// PlayerNew.GetArmorShown: peers receive the visible item in the regular
// armor slot. Only the owner's Bag carries both armor and vanity layers.
const vanity = { 0: 18, 2: 19, 3: 20, 4: 21, 5: 22, 6: 23, 7: 24 };
for (const [base, overlay] of Object.entries(vanity))
  spots[overlay] = spots[base];
const capacity = 100;
// NPC$NPCLoaded's three merchant lists; buyback is tracked separately.
const stock = new Set([
  3,
  60,
  62,
  63,
  73,
  75,
  76,
  77,
  78,
  79,
  80,
  106,
  107,
  108,
  109,
  123,
  148,
  157,
  158,
  162,
  ...Array.from({ length: 51 }, (_, i) => 163 + i),
]);
// NPC$NPCLoaded.CreateNPCMystery: Tolen 1..13, then Tara 1..2 in
// the Bag bit mask. The stock belongs to the world, not a merchant session.
const masterSwords = new Map(
  [...Array.from({ length: 13 }, (_, i) => 163 + i), 212, 213].map((id, i) => [
    item(id),
    1 << i,
  ]),
);
export function loadSwordStock(sql) {
  sql.exec(
    'CREATE TABLE IF NOT EXISTS sword_stock(id INTEGER PRIMARY KEY, sold INTEGER NOT NULL)',
  );
  const [row] = sql.exec('SELECT sold FROM sword_stock WHERE id=1');
  if (row) return row.sold;
  // First upgrade only: don't mint replacements for swords already saved.
  let sold = 0;
  for (const { id } of sql.exec(`
    SELECT json_extract(slot.value, '$[0]') AS id FROM bags, json_each(bags.body, '$.slots') slot
    UNION SELECT json_extract(slot.value, '$[0]') AS id FROM fixtures, json_each(fixtures.contents) slot
  `))
    sold |= masterSwords.get(id) ?? 0;
  sql.exec('INSERT INTO sword_stock VALUES(1,?)', sold);
  return sold;
}

// One basic tool of each kind is a permanent fallback. It cannot be farmed
// into gold, tradable stacks or extra death drops by repeated reconnects.
const basicTools = [24, 25, 26].map(item);
function ensureTools(state) {
  let changed = false;
  for (const [i, id] of basicTools.entries()) {
    if (state.slots.some(([n]) => n === id) || state.slots.length >= capacity)
      continue;
    state.slots.push([id, 1]);
    if (state.gear[15 + i] === NOTHING) state.gear[15 + i] = id;
    changed = true;
  }
  return changed;
}
function starter() {
  const gear = Array(28).fill(NOTHING);
  gear[10] = item(27);
  gear[15] = item(24);
  gear[16] = item(25);
  gear[17] = item(26);
  gear[2] = item(140);
  gear[6] = item(141);
  gear[7] = item(139);
  gear[27] = item(24);
  return {
    slots: [24, 25, 27, 22, 26, 139, 140, 141].map((n) => [
      item(n),
      n === 22 ? 4 : 1,
    ]),
    gear,
    quick: 0,
    money: 0,
  };
}
function fits(slot, id) {
  if (
    !Number.isInteger(slot) ||
    slot < 0 ||
    slot > 27 ||
    slot === 12 ||
    slot === 13
  )
    return false;
  if (id === NOTHING) return true;
  if (!validItem(id)) return false;
  const [, spot, type] = catalog[id - NOTHING];
  if (slot === 27) return true;
  if (slot === 10) return [1, 2, 3, 4, 11, 13, 15].includes(type);
  if (slot === 11) return [1, 2, 3, 4, 10, 11].includes(type);
  if (spots[slot] != null) return spot === spots[slot];
  return type === { 14: 11, 15: 1, 16: 2, 17: 3, 25: 14 }[slot];
}
function take(state, id, count) {
  if (!validItem(id) || !stackSize(count)) return false;
  if (
    basicTools.includes(id) &&
    state.slots.reduce((n, [type, k]) => n + (type === id ? k : 0), 0) <= count
  )
    return false;
  for (const s of state.slots) {
    if (s[0] !== id) continue;
    const n = Math.min(count, s[1]);
    s[1] -= n;
    count -= n;
    if (!count) break;
  }
  state.slots = state.slots.filter((s) => s[1]);
  return count === 0;
}
function give(state, id, count) {
  if (!validItem(id) || !stackSize(count)) return false;
  if (id === item(160)) {
    state.money += count;
    return true;
  }
  const s = state.slots.find(([n, k]) => n === id && k + count <= 999);
  if (s) s[1] += count;
  else state.slots.push([id, count]);
  return state.slots.length <= capacity;
}
export class Inventory {
  constructor(world, p, name) {
    this.world = world;
    this.p = p;
    this.buyback = new Map();
    this.name = name;
    const [row] = world.sql.exec(
      'SELECT body FROM bags WHERE identity=? AND name=?',
      p.key,
      name,
    );
    this.state = row ? JSON.parse(row.body) : starter();
    if (!row || ensureTools(this.state)) this.save();
    this.profile();
  }
  save(state = this.state) {
    this.world.sql.exec(
      'INSERT OR REPLACE INTO bags VALUES(?,?,?)',
      this.p.key,
      this.name,
      JSON.stringify(state),
    );
  }
  held() {
    return {
      player_id: this.p.id,
      armor_pos: -1,
      item_held: this.state.gear[27],
    };
  }
  profile(previous) {
    const { gear } = this.state;
    for (const [slot, name] of Object.entries(visible)) {
      const overlay = gear[vanity[slot]] ?? NOTHING;
      const shown = overlay === NOTHING ? gear[slot] : overlay;
      const field = name + '_equipped';
      const changed = this.p.profile[field] !== shown;
      this.p.profile[field] = shown;
      if (previous && changed)
        this.world.broadcast(
          'ItemHeldChanged',
          { player_id: this.p.id, armor_pos: +slot, item_held: shown },
          this.p,
        );
    }
    if (previous && previous[27] !== gear[27])
      this.world.broadcast('ItemHeldChanged', this.held(), this.p);
    const wings = gear[26] === NOTHING ? -121 : -122;
    if (previous && this.p.profile.wings_equipped !== wings)
      this.world.broadcast(
        'PlayerBuff',
        { char_id: this.p.id, type: wings },
        this.p,
      );
    this.p.profile.wings_equipped = wings;
  }
  sync() {
    const { slots, gear, money, quick } = this.state;
    const nums = Array(capacity).fill(NOTHING),
      counts = Array(capacity).fill(1);
    slots.forEach(([id, n], i) => {
      nums[i] = id;
      counts[i] = n;
    });
    // Older Cloud-4 decoders don't know the extra field.
    const bag = { nums, counts, gear, money, quick };
    if (this.p.balanced) bag.soldSwords = this.world.soldSwords;
    this.p.send('Bag', bag);
  }
  // No partial debits on full bags, failed recipes or stale chest requests.
  change(fn) {
    const next = structuredClone(this.state);
    if (!fn(next) || next.money < 0 || next.money > 2147483647) return false;
    if (next.slots.length < this.state.slots.length) ensureTools(next);
    const counts = new Map();
    for (const [id, n] of next.slots) counts.set(id, (counts.get(id) ?? 0) + n);
    next.gear = next.gear.map((id) => (counts.has(id) ? id : NOTHING));
    // Only the held item and quick tools are aliases; a second ring needs a second copy.
    if (next.gear[8] === next.gear[9] && counts.get(next.gear[8]) === 1)
      next.gear[9] = NOTHING;
    const previous = this.state.gear;
    this.save(next);
    this.state = next;
    this.profile(previous);
    return true;
  }
  spill() {
    // Equipped slots are references into the bag, not additional stacks.
    const drops = [];
    const keep = new Set(basicTools);
    for (const [id, count] of this.state.slots) {
      const amount = count - Number(keep.delete(id));
      if (amount) drops.push([id, amount]);
    }
    // Commit the loss before publishing pickups. Gold is a separate wallet.
    this.change((s) => {
      s.slots = [];
      s.gear.fill(NOTHING);
      ensureTools(s);
      s.gear[27] = basicTools[0];
      s.quick = 0;
      return true;
    });
    const { x, y } = this.p.profile;
    for (const [id, count] of drops) this.world.life.scatter(x, y, id, count);
  }
  exchange(debits, credits = []) {
    return this.change(
      (s) =>
        debits.every((pair) => take(s, ...pair)) &&
        credits.every((pair) => give(s, ...pair)),
    );
  }
  has(id) {
    return this.state.slots.some((s) => s[0] === id);
  }
  spend(id, count = 1) {
    return this.exchange([[id, count]]);
  }
  pickup(id, count) {
    if (!this.exchange([], [[id, count]])) return false;
    this.sync();
    return true;
  }
  craft(id) {
    const [, , , , station, yieldCount, ...required] = catalog[id - NOTHING];
    if (!yieldCount || !required.length) return false;
    if (station) {
      const rows = this.world.sql.exec(
        'SELECT x,y FROM fixtures WHERE type=? AND y BETWEEN ? AND ?',
        item([0, 19, 57, 58][station]),
        this.p.profile.y - 512,
        this.p.profile.y + 512,
      );
      if (![...rows].some((r) => distance(r, this.p.profile) <= 512))
        return false;
    }
    return this.change((s) => {
      for (let i = 0; i < required.length; i += 2) {
        const ingredient = required[i],
          n = required[i + 1];
        if (ingredient !== 13) {
          if (!take(s, item(ingredient), n)) return false;
          continue;
        }
        // CraftItem accepts any combination of cherry, poplar and walnut boards.
        let left = n;
        for (const wood of [13, 14, 15]) {
          const available = s.slots.reduce(
            (sum, [id, k]) => sum + (id === item(wood) ? k : 0),
            0,
          );
          const amount = Math.min(left, available);
          if (amount) take(s, item(wood), amount);
          left -= amount;
        }
        if (left) return false;
      }
      return give(s, id, yieldCount);
    });
  }
  buySword(id, bit, cost) {
    const w = this.world;
    if (w.soldSwords & bit) {
      this.p.notice(
        'Sold out. Only one of each Swordmaster sword is sold per world.',
      );
      return false;
    }
    const next = structuredClone(this.state);
    if (next.money < cost || !give(next, id, 1)) return false;
    next.money -= cost;
    // No await or notifications between claiming the model and saving the
    // purchase. Publish the new state only after both writes succeed.
    const sale = w.transactionSync(() => {
      const [row] = w.sql.exec(
        'UPDATE sword_stock SET sold=sold | ? WHERE id=1 AND (sold & ?)=0 RETURNING sold',
        bit,
        bit,
      );
      if (row) this.save(next);
      return row;
    });
    if (!sale) return false;
    this.state = next;
    w.soldSwords = sale.sold;
    // World.receive already syncs the buyer, including on denial.
    for (const peer of w.online)
      if (peer !== this.p && peer.balanced) peer.bag.sync();
    return true;
  }
  command({ op, a, b }) {
    if (!Number.isInteger(a) || !Number.isInteger(b)) return false;
    if (op === 'equip')
      return this.change((s) => {
        if (!fits(a, b) || (b !== NOTHING && !s.slots.some(([id]) => id === b)))
          return false;
        s.gear[a] = b;
        return true;
      });
    if (op === 'quick')
      return this.change((s) => {
        if (a < -1 || a >= capacity) return false;
        s.quick = a;
        return true;
      });
    if (op === 'move')
      return this.change((s) => {
        if (!s.slots[a] || b < 0 || b >= s.slots.length) return false;
        s.slots.splice(b, 0, ...s.slots.splice(a, 1));
        return true;
      });
    if (!validItem(a)) return false;
    const offset = a - NOTHING,
      [cost, , type, byproduct] = catalog[offset];
    switch (op) {
      case 'delete':
        return this.spend(a, b);
      case 'use':
        return (
          [7, 8].includes(type) &&
          this.exchange([[a, 1]], byproduct ? [[item(byproduct), 1]] : [])
        );
      case 'craft':
        return this.craft(a);
      case 'sell':
      case 'buy': {
        const ammo = a === item(130),
          sword = masterSwords.get(a);
        // Special stock belongs to Chris and the Swordmaster respectively.
        // The player may still sell to any merchant.
        const vendor = op === 'sell' ? null : ammo ? -128 : sword ? -126 : null;
        if (
          !this.world.life
            .villagers()
            .some(
              (npc) =>
                (vendor === null || vendor === npc.id) &&
                distance(npc, this.p.profile) <= 640,
            )
        )
          return false;
        if (op === 'buy' && sword) return this.buySword(a, sword, cost);
        // Ignore client quantities. A single round never creates a discounted pack.
        if (op === 'buy' && ammo) {
          return this.change((s) => {
            s.money -= 30;
            return give(s, a, 15);
          });
        }
        const sold = this.buyback.get(a) ?? 0,
          resale = ammo ? 1 : Math.floor(cost * 0.3);
        if (op === 'sell') {
          if (
            !this.change((s) => {
              s.money += resale;
              return take(s, a, 1);
            })
          )
            return false;
          if (sword) this.p.notice('Swordmaster swords cannot be bought back.');
          else if (!ammo) this.buyback.set(a, sold + 1);
          return true;
        }
        if (!sold && !stock.has(offset)) return false;
        if (
          !this.change((s) => {
            s.money -= sold ? resale : cost;
            return give(s, a, 1);
          })
        )
          return false;
        if (sold) this.buyback.set(a, sold - 1);
        return true;
      }
    }
    return false;
  }
}
