import { AIR, SIDE, TILE, PIXELS, surface } from './terrain.js';
import { item, validItem, stackSize } from './objects.js';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const tile = (v) => Math.floor(v / TILE);
const ENEMY = 'Enemy',
  STOCK = 'LiveStock';
const TAR = -32768,
  BAT = -32767,
  SHEEP = -128;
const loot = new Map([
  [TAR, 23],
  [BAT, 74],
  [TAR + 2, 104],
  [TAR + 3, 105],
  [SHEEP, 68],
  [SHEEP + 1, 120],
  [SHEEP + 2, 132],
]);
// Active-session entities. The original client animates pickups and credits the
// target's inventory itself, and handles player contact damage in PlayerNew.
export class Life {
  constructor(world) {
    this.world = world;
    this.drops = new Map();
    this.bugs = new Map();
    this.fish = new Map();
    this.mobs = new Map();
    this.nextDrop = 0;
    this.nextMob = 0;
    this.last = 0;
  }
  solid(x, y) {
    if (x < 0 || x >= PIXELS || y < 0 || y >= PIXELS) return true;
    const type = this.world.terrain.get(tile(x), tile(y), true);
    return type !== AIR && type !== -100 && type !== -99;
  }
  drop(x, y, item_type, count = 1, velocity = 0) {
    if (!validItem(item_type) || !stackSize(count)) return;
    if (this.drops.size >= 256) this.removeDrop(this.drops.keys().next().value);
    const collectable_id = (this.nextDrop = (this.nextDrop + 1) % 32768);
    const now = Date.now();
    const packet = {
      x: Math.round(x),
      y: Math.round(y),
      item_type,
      count,
      collectable_id,
      vel_init: velocity,
      angle: 0,
    };
    this.drops.set(collectable_id, {
      packet,
      vx: velocity,
      vy: Math.abs(velocity) / 2,
      ready: now + (velocity ? 1500 : 450),
      expires: now + 300000,
    });
    this.world.broadcast('CollectableSpawn', packet);
  }
  removeDrop(collectable_id, player) {
    const { packet } = this.drops.get(collectable_id);
    this.drops.delete(collectable_id);
    if (!player)
      return this.world.broadcast('CollectableRemoved', { collectable_id });
    this.world.broadcast('CollectableCollected', {
      collectable_id,
      player_id: player.id,
    });
    if (!player.entities)
      player.send('InventoryAdd', {
        item_type: packet.item_type,
        item_count: packet.count,
      });
  }
  villagers(p) {
    // NPCInitial selects the built-in character/dialogue by id. Its GetNPC()
    // does not copy coordinates; send the matching position packet as well.
    for (const [i, tx] of [347, 357, 365].entries()) {
      const pos = { id: -128 + i, x: tx * TILE, y: surface(tx) * TILE };
      p.send('NPCInitial', pos);
      p.send('NPCUpdateUDP', { ...pos, dir: 1 });
    }
  }
  join(p) {
    for (const b of this.bugs.values()) p.send('BugSpawned', b);
    for (const { stateHealth, ...fish } of this.fish.values())
      p.send('TroutSpawned', fish);
    for (const { packet } of this.drops.values())
      p.send('CollectableSpawn', { ...packet, vel_init: 0 });
    for (const m of this.mobs.values()) {
      p.send(m.group + 'Spawned', this.spawnPacket(m));
      p.send(m.group + 'UpdateTCP', this.stats(m));
    }
    this.populate(p, Date.now());
  }
  spawnPacket({ x, y, id, type, size, state }) {
    return { x, y, id, type, size, state };
  }
  stats(m) {
    const data = { id_entity: m.id, state: m.state, health: m.health };
    if (m.group === STOCK) data.sheared = !!m.sheared;
    return data;
  }
  populate(p, now) {
    if (now < p.spawnAt) return;
    p.spawnAt = now + 12000;
    const near = [...this.mobs.values()].filter(
      (m) => distance(p.profile, m) < 1300,
    );
    const underground = tile(p.profile.y) < surface(tile(p.profile.x)) - 5;
    if (!underground) {
      const tx = tile(p.profile.x);
      const id = Math.floor(tx / 116),
        center = id * 116 + 58;
      if (
        center < SIDE &&
        Math.abs(center - tx) < 40 &&
        !this.fish.has(id) &&
        this.world.terrain.get(center, 350, true) === -100
      ) {
        const fish = {
          x: center * TILE,
          y: 350 * TILE,
          id_byte: id,
          size: 1,
          state: 1,
        };
        this.fish.set(id, fish);
        this.world.broadcast('TroutSpawned', fish);
      }
      const area = Math.floor(tx / 32);
      if (!this.bugs.has(area)) {
        const x = clamp(tx + 6, 0, SIDE - 1);
        const bug = {
          x: x * TILE,
          y: (surface(x) + 1) * TILE,
          id: area,
          type: -128 + (area % 2),
        };
        this.bugs.set(area, bug);
        this.world.broadcast('BugSpawned', bug);
      }
    }
    const kinds = underground
      ? [BAT, TAR + 2, TAR + 3]
      : [SHEEP, SHEEP + 1, SHEEP + 2, TAR, BAT];
    for (const type of kinds) {
      if (this.mobs.size >= 20 || near.some((m) => m.type === type)) continue;
      const group = type >= SHEEP ? STOCK : ENEMY;
      const offset = [-9, 12, -16, 19, -22][kinds.indexOf(type)];
      const tx = clamp(tile(p.profile.x) + offset, 1, SIDE - 2);
      let x = tx * TILE,
        y = surface(tx) * TILE;
      if (underground) {
        y = Math.floor(p.profile.y / TILE) * TILE;
        for (let i = 0; i < Math.abs(offset) && this.solid(x, y); i++)
          x -= Math.sign(offset) * TILE;
        if (Math.abs(x - p.profile.x) < 96 || this.solid(x, y)) continue;
      }
      if (type === BAT && !underground) y += 4 * TILE;
      if (this.solid(x, y)) continue;
      while (this.mobs.has(this.nextMob))
        this.nextMob = (this.nextMob + 1) % 128;
      const id = this.nextMob;
      this.nextMob = (id + 1) % 128;
      const m = {
        id,
        group,
        x,
        y,
        type,
        size: 1,
        health: 20,
        state: 0,
        dir: 1,
        vy: 0,
        hitAt: 0,
      };
      this.mobs.set(id, m);
      this.world.broadcast(group + 'Spawned', this.spawnPacket(m));
    }
  }
  removeMob(m) {
    this.mobs.delete(m.id);
    this.world.broadcast(
      m.group + 'Removed',
      m.group === STOCK ? { id_byte: m.id } : { enemy_id: m.id },
    );
  }
  damage(p, { type, id, damage }) {
    const m = this.mobs.get(id),
      now = Date.now();
    if (
      !m ||
      type !== (m.group === ENEMY ? 0 : 1) ||
      distance(m, p.profile) > 640 ||
      now < m.hitAt ||
      !Number.isInteger(damage)
    )
      return;
    if (damage === -1 && m.type === SHEEP && !m.sheared) {
      m.sheared = now;
      this.drop(m.x, m.y, item(66));
    } else if (damage > 0 && damage <= 32767)
      m.health = Math.max(0, m.health - damage);
    else return;
    m.hitAt = now + 200;
    if (!m.health) m.state = 3;
    this.world.broadcast(m.group + 'UpdateTCP', this.stats(m));
    if (!m.health) {
      this.removeMob(m);
      this.drop(m.x, m.y, item(loot.get(m.type)));
      if (m.group === ENEMY) this.drop(m.x + 8, m.y, item(160));
      else if (m.type === SHEEP && !m.sheared)
        this.drop(m.x + 8, m.y, item(67));
    }
  }
  receive(p, kind, d) {
    if (kind === 'BugRemove') {
      const bug = this.bugs.get(d.id);
      if (!bug || distance(bug, p.profile) > 640) return;
      this.bugs.delete(d.id);
      this.world.broadcast(kind, { id: d.id, reason: -127 }, p);
      return;
    }
    if (kind === 'MobDamage' && d.type === 2) {
      const fish = this.fish.get(d.id);
      if (
        !fish ||
        distance(fish, p.profile) > 640 ||
        !Number.isInteger(d.damage) ||
        d.damage === 0 ||
        d.damage < -1
      )
        return;
      const health =
        d.damage === -1 ? 0 : Math.max(0, (fish.stateHealth ?? 20) - d.damage);
      this.world.broadcast('TroutUpdateTCP', {
        id_entity: d.id,
        state: health ? 1 : 3,
        health,
      });
      if (health) fish.stateHealth = health;
      else {
        this.fish.delete(d.id);
        this.world.broadcast('TroutRemoved', { id_byte: d.id });
        this.drop(fish.x, fish.y, item(115));
      }
      return;
    }
    if (kind === 'MobDamage') return this.damage(p, d);
    if (
      kind === 'CollectableSpawn' &&
      Number.isInteger(d.x) &&
      Number.isInteger(d.y) &&
      distance(p.profile, d) < 160 &&
      Number.isInteger(d.vel_init)
    )
      this.drop(d.x, d.y, d.item_type, d.count, clamp(d.vel_init, -240, 240));
  }
  fall(body, v, dt) {
    v.vy = Math.max(-640, v.vy - 850 * dt);
    const dy = Math.round(v.vy * dt);
    // Probe in sub-tile steps so loose items cannot tunnel through thin floors.
    for (let i = 0; i < Math.abs(dy); i += 12) {
      const y = body.y + Math.sign(dy) * Math.min(12, Math.abs(dy) - i);
      if (this.solid(body.x + 8, y)) {
        if (dy < 0) body.y = (tile(y) + 1) * TILE;
        v.vy = 0;
        break;
      }
      body.y = y;
    }
  }
  tick(now) {
    const players = this.world.online;
    if (!players.length) return;
    const dt = clamp((now - this.last) / 1000, 0, 0.15);
    this.last = now;
    for (const p of players) this.populate(p, now);
    for (const [id, fish] of this.fish) {
      const dir = Math.cos(now / 3000) > 0 ? 1 : 0;
      const x = fish.x + (dir ? 1 : -1) * 30 * dt;
      if (this.world.terrain.get(tile(x), tile(fish.y), true) === -100)
        fish.x = x;
      this.world.broadcast('TroutUpdateUDP', {
        id_byte: id,
        x: fish.x,
        y: fish.y,
        dir,
      });
    }
    for (const [id, d] of this.drops) {
      if (now > d.expires) {
        this.removeDrop(id);
        continue;
      }
      const b = d.packet;
      const x = Math.round(b.x + d.vx * dt);
      if (!this.solid(x, b.y)) b.x = x;
      this.fall(b, d, dt);
      d.vx *= d.vy === 0 ? 0.3 : 0.94;
      if (now >= d.ready) {
        const target = players.find(
          (p) =>
            Math.abs(p.profile.x - b.x) <= 90 &&
            Math.abs(p.profile.y + 20 - b.y) <= 105,
        );
        if (target) this.removeDrop(id, target);
      }
    }
    for (const m of this.mobs.values()) {
      const target = players
        .map((p) => p.profile)
        .reduce((a, b) => (distance(a, m) < distance(b, m) ? a : b));
      const dist = distance(target, m);
      if (dist > 1800) {
        this.removeMob(m);
        continue;
      }
      const prev = m.state,
        ox = m.x,
        oy = m.y;
      const chase = m.group === ENEMY && dist < 650;
      const dx = chase ? target.x - m.x : Math.sin(now / 3000 + m.id * 5) * 80;
      const speed = chase ? 88 : 32;
      if (Math.abs(dx) > 5) m.dir = dx > 0 ? 1 : 0;
      const x = m.x + clamp(dx, -speed * dt, speed * dt);
      if (m.type === BAT) {
        const y =
          m.y +
          clamp(
            target.y + 30 + Math.sin(now / 500) * 36 - m.y,
            -speed * dt,
            speed * dt,
          );
        if (!this.solid(x, y)) {
          m.x = x;
          m.y = y;
        }
      } else {
        if (
          m.vy === 0 &&
          this.solid(m.x + 8, m.y - 1) &&
          (this.solid(x + 8, m.y) || chase)
        )
          m.vy = 310;
        if (!this.solid(x + 8, m.y)) m.x = x;
        this.fall(m, m, dt);
      }
      m.state = m.vy > 0 ? 2 : m.x !== ox ? 1 : 0;
      const regrow = m.sheared && now - m.sheared > 120000;
      if (regrow) m.sheared = 0;
      if (prev !== m.state || regrow)
        this.world.broadcast(m.group + 'UpdateTCP', this.stats(m));
      if (ox !== m.x || oy !== m.y)
        this.world.broadcast(m.group + 'UpdateUDP', {
          id_entity: m.id,
          x: m.x,
          y: m.y,
          dir: m.dir,
        });
    }
  }
}
