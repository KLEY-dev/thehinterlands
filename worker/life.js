import {
  AIR,
  SIDE,
  TILE,
  PIXELS,
  wrap,
  deltaX,
  distance,
  WATER,
  LAVA,
} from './terrain.js';
import { item, validItem, stackSize } from './objects.js';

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
// WorldNew cutoffs and Enemy.GetSize use pixel heights, not tile indices.
const stone = Math.floor(PIXELS * 0.7),
  air = Math.floor(PIXELS * 0.8);
export function enemySize(y, roll = Math.floor(Math.random() * 100)) {
  const [large, medium] =
    y > air - 10 * TILE ? [5, 20] : y > stone - 10 * TILE ? [15, 60] : [30, 80];
  return roll < large ? 3 : roll < medium ? 2 : 1;
}
export function healthFor(type, size) {
  const table =
    type === TAR + 2
      ? [40, 200, 400]
      : type === TAR + 3
        ? [60, 300, 600]
        : [20, 100, 200];
  return table[size - 1];
}
// GameInstance picks bats 1/20 by day, 19/20 by night, with a further
// coin flip below the stone cutoff. Remaining spawns are depth-specific tars.
export function enemyType(
  y,
  hour,
  roll = Math.floor(Math.random() * 20),
  coin = Math.random(),
) {
  const night = hour > 18 || hour < 6;
  if ((roll === 0) !== night || (y < stone && coin < 0.5)) return BAT;
  return y > stone ? TAR : y > PIXELS / 2 ? TAR + 2 : TAR + 3;
}
// EnemyTar.Draw loops its attack animation only in state 8. The animation's
// enemy_attacked event arms Enemy.HitPlayer on the phone. Do not also send
// PvP damage: the APK tests overlap again at impact and applies its own armor.
const ATTACK = 8;
const STUNNED = 13,
  HIT = 16;
const STEP_MS = 20;
// LiveStock.SetDefaults: all three species share one square collision box.
const bodySize = (size) => size * TILE * 1.1;
function hitDirection(m, player, dir) {
  // MobDamage.dir is the swing/projectile direction, never an impulse size.
  if (dir === 1 || dir === -1) return dir;
  return deltaX(m.x, player.x) < 0 ? -1 : 1;
}
const scatterSpeeds = [4, 8, 12, 20];
function tarInReach(m, player) {
  // Enemy.SetDefaults, EnemyTar.SetDefaults and Enemy.UpdateAttackBox.
  const width = m.size * TILE * 1.1,
    reach = width * 0.1;
  const dx = deltaX(player.x, m.x),
    dy = player.y - m.y;
  const playerWidth = TILE * 2 * 0.75,
    playerHeight = TILE * 3 * 0.9;
  const left = dx + playerWidth / 2 < width / 2;
  return (
    dx + playerWidth >= (left ? -reach : 0) &&
    dx <= width + (left ? 0 : reach) &&
    dy + playerHeight >= 0 &&
    dy <= width * 0.8 * 1.5
  );
}

function nextId(map) {
  for (let id = 0; id < 128; id++) if (!map.has(id)) return id;
  throw Error('Entity limit');
}
const inRange = (a, b) =>
  Math.abs(deltaX(a.x, b.x)) <= 2880 && Math.abs(a.y - b.y) <= 1800;
// Active-session entities. Only the server credits a pickup; the APK still animates it.
export class Life {
  constructor(world) {
    this.world = world;
    this.drops = new Map();
    this.bugs = new Map();
    this.fish = new Map();
    this.mobs = new Map();
    this.nextDrop = 0;

    this.last = 0;
  }
  solid(x, y) {
    if (y < 0 || y >= PIXELS) return true;
    const type = this.world.terrain.get(tile(x), tile(y), true);
    return type !== AIR && type !== WATER && type !== LAVA;
  }
  // ServerGame.SpawnCollectible uses Collectable.vel_initials for trees and
  // removed furniture, but not for ordinary mined tiles or player-thrown stacks.
  scatter(x, y, type, count = 1) {
    const speed =
      scatterSpeeds[Math.floor(Math.random() * scatterSpeeds.length)];
    this.drop(x, y, type, count, Math.random() < 0.5 ? -speed : speed, true);
  }
  // A tree creates several pickups on the same frame. Alternate launch sides
  // and sample the APK's speeds without replacement per side so equal rolls
  // can't send the entire crown down a single trajectory.
  treeBurst() {
    let side = Math.random() < 0.5 ? -1 : 1;
    const left = [],
      right = [];
    return (x, y, type) => {
      const speeds = side < 0 ? left : right;
      if (!speeds.length) speeds.push(...scatterSpeeds);
      const index = Math.floor(Math.random() * speeds.length);
      const velocity = side * speeds.splice(index, 1)[0];
      side = -side;
      // Separate the origins slightly even before the first client physics
      // frame. Don't offset a pickup into a block beside the trunk.
      const start = wrap(x + velocity / 2);
      const edge = start + (velocity > 0 ? TILE * 0.8 : 0);
      this.drop(this.solid(edge, y) ? x : start, y, type, 1, velocity, true);
    };
  }
  drop(x, y, item_type, count = 1, velocity = 0, scattered = false) {
    if (!validItem(item_type) || !stackSize(count)) return;
    if (this.drops.size >= 256) this.removeDrop(this.drops.keys().next().value);
    const collectable_id = (this.nextDrop = (this.nextDrop + 1) % 32768);
    const now = Date.now();
    const packet = {
      x: wrap(Math.round(x)),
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
      scattered,
      stepAt: now,
      ready: now + (scattered ? 1250 : velocity ? 1500 : 450),
      expires: now + 300000,
    });
    this.world.broadcast('CollectableSpawn', packet);
  }
  removeDrop(collectable_id, player) {
    const { packet } = this.drops.get(collectable_id);
    if (player && !player.bag.pickup(packet.item_type, packet.count))
      return false;
    this.drops.delete(collectable_id);
    if (!player)
      return this.world.broadcast('CollectableRemoved', { collectable_id });
    this.world.broadcast('CollectableCollected', {
      collectable_id,
      player_id: player.id,
    });
    return true;
  }
  villagers() {
    // NPCInitial selects the built-in character/dialogue by id. Its GetNPC()
    // does not copy coordinates; send the matching position packet as well.
    return Array.from({ length: 3 }, (_, i) => {
      const x = this.world.spawn.x - 4 * TILE * (i + 1);
      return {
        id: -128 + i,
        x,
        y: this.world.terrain.surface(tile(x)) * TILE,
      };
    });
  }
  sendVillagers(p) {
    for (const pos of this.villagers()) {
      p.send('NPCInitial', pos);
      p.send('NPCUpdateUDP', { ...pos, dir: 1 });
    }
  }
  join(p) {
    for (const b of this.bugs.values()) p.send('BugSpawned', b);
    for (const fish of this.fish.values()) {
      const { x, y, id_byte, size, state } = fish;
      p.send('TroutSpawned', { x, y, id_byte, size, state });
      p.send('TroutUpdateTCP', {
        id_entity: fish.id_byte,
        state: fish.state,
        health: fish.stateHealth,
      });
    }
    for (const { packet, scattered, vx } of this.drops.values())
      p.send('CollectableSpawn', {
        ...packet,
        vel_init: scattered ? Math.trunc(vx) : 0,
      });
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
    // Seed an initial population on join. Subsequent attempts follow the
    // separate 5 / 10 / 30 second GameInstance timers.
    const initial = p.nextFish === undefined;
    if (!initial && now < p.nextFish && now < p.nextBug && now < p.nextLand)
      return;
    const { terrain } = this.world,
      player = p.profile,
      tx = tile(player.x),
      ty = tile(player.y);
    const near = (map, group) =>
      [...map.values()].filter(
        (m) => (!group || m.group === group) && inRange(player, m),
      ).length;
    const surface = ty >= terrain.surface(tx) - 5;
    let fishCount = near(this.fish),
      bugCount = near(this.bugs);
    // Probe actual water, including when swimming below the ocean surface.
    if (initial || now >= p.nextFish) {
      p.nextFish = now + 5000;
      for (const offset of [6, -6, 12, -12, 18, -18, 24, -24, 30, -30]) {
        if (fishCount >= 4) break;
        const col = wrap(tx + offset, SIDE),
          x = col * TILE,
          top = terrain.surface(col);
        const row = [ty, ty - 2, top - 2, top - 3].find(
          (y) =>
            y >= 1 &&
            y < SIDE &&
            Math.abs(y - ty) < 40 &&
            this.troutFits(x, y * TILE),
        );
        if (
          row === undefined ||
          [...this.fish.values()].some(
            (f) => distance(f, { x, y: row * TILE }) < TILE,
          )
        )
          continue;
        const id_byte = nextId(this.fish),
          fish = { x, y: row * TILE, id_byte, size: 2, state: 1 };
        this.fish.set(id_byte, { ...fish, stateHealth: healthFor(null, 3) });
        this.world.broadcast('TroutSpawned', fish);
        fishCount++;
        if (!initial) break;
      }
    }
    if (initial || now >= p.nextBug) {
      p.nextBug = now + 10000;
      // GameInstance chooses a nearby tree that has no resident bug.
      const candidates = [];
      for (const t of this.world.plants.trees.values()) {
        const x = t.x_tile * TILE,
          y = (t.y_tile + 1) * TILE;
        if (
          Math.abs(deltaX(x, player.x)) > 2880 ||
          Math.abs(y - player.y) > 600
        )
          continue;
        if (![...this.bugs.values()].some((b) => b.x === x && b.y === y))
          candidates.push({ x, y });
      }
      while (bugCount < 4 && candidates.length) {
        const [point] = candidates.splice(
          Math.floor(Math.random() * candidates.length),
          1,
        );
        const id = nextId(this.bugs),
          bug = { ...point, id, type: -128 + Math.floor(Math.random() * 2) };
        this.bugs.set(id, bug);
        this.world.broadcast('BugSpawned', bug);
        bugCount++;
        if (!initial) break;
      }
    }
    if (!initial && now < p.nextLand) return;
    p.nextLand = now + 30000;
    for (const group of [STOCK, ENEMY]) {
      if (group === STOCK && !surface) continue;
      const cap = group === STOCK ? 4 : 3;
      let count = near(this.mobs, group);
      const side = Math.random() < 0.5 ? -30 : 30;
      const offsets = initial
        ? [-9, 12, -16, 19, -22, 26, -30, 34]
        : [side, -side];
      for (const offset of offsets) {
        if (count >= cap) break;
        const col = wrap(tx + (group === STOCK ? offset : -offset), SIDE),
          x = col * TILE;
        const type =
          group === STOCK
            ? SHEEP + (initial ? count % 3 : Math.floor(Math.random() * 3))
            : enemyType(player.y, Math.floor(this.world.clock() / 60));
        let row = terrain.surface(col);
        if (!surface) {
          // Find a real cave opening rather than spawning inside stone.
          row = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5]
            .map((d) => ty + d)
            .find(
              (y) =>
                y > 0 &&
                y < SIDE - 2 &&
                terrain.get(col, y, true) === AIR &&
                terrain.get(col, y + 1, true) === AIR,
            );
          if (row === undefined) continue;
        } else if (type === BAT) row += 4;
        else if (!this.solid(x, row * TILE - 1)) continue;
        // A size-2 animal spans three columns. Start above the highest
        // supporting tile and reject placements inside edited terrain.
        if (group === STOCK) {
          for (let i = 1; i * TILE < bodySize(2); i++)
            row = Math.max(row, terrain.surface(wrap(col + i, SIDE)));
          if (!this.stockFits(x, row * TILE, 2)) continue;
        }
        const y = row * TILE;
        if (
          [...this.mobs.values()].some(
            (m) => m.group === group && distance(m, { x, y }) < TILE * 2,
          )
        )
          continue;
        if (
          this.solid(x, y) ||
          this.solid(x, y + TILE) ||
          !inRange(player, { x, y })
        )
          continue;
        const id = nextId(this.mobs),
          size = group === STOCK ? 2 : enemySize(y);
        const m = {
          id,
          group,
          x,
          y,
          type,
          size,
          health: healthFor(type, size),
          state: group === ENEMY && type !== BAT ? 0 : 1,
          dir: 1,
          vy: 0,
          hitAt: 0,
        };
        this.mobs.set(id, m);
        count++;
        this.world.broadcast(group + 'Spawned', this.spawnPacket(m));
        this.world.broadcast(group + 'UpdateTCP', this.stats(m));
        if (!initial) break;
      }
    }
  }
  removeMob(m) {
    this.mobs.delete(m.id);
    this.world.broadcast(
      m.group + 'Removed',
      m.group === STOCK ? { id_byte: m.id } : { enemy_id: m.id },
    );
  }
  // Enemy.Damage and LiveStock.Damage: VEL_PLAYER_DAMAGED is 7 pixels
  // per physics step. Ignore client x/y; collision and origin belong to us.
  knockBack(m, dir, now) {
    const size = bodySize(m.size);
    const width = m.type === BAT ? size / 2 : size;
    const height = m.group === ENEMY && m.type !== BAT ? size * 0.8 : size;
    const grounded = !m.vy && this.blocked(m.y - 1, m.x, width, true);
    // EntityNew.Stunned doesn't restart its timer for a second hit.
    const stunUntil = m.hit?.stunUntil >= now ? m.hit.stunUntil : now + 500;
    m.hit = {
      width,
      height,
      grounded,
      vx: 7 * (grounded ? 6 : 4) * dir,
      vy: 7,
      stepAt: now,
      stunUntil,
      motionUntil: now + 500,
    };
    m.state = m.group === ENEMY ? STUNNED : HIT;
    if (m.group === STOCK) {
      m.dir = dir;
      m.walk = null;
    }
  }
  // Probe every tile along the leading edge, including the middle of large
  // mobs. The far edge is exclusive so a floor doesn't act as a wall.
  blocked(edge, start, length, vertical) {
    for (let i = tile(start); i < Math.ceil((start + length) / TILE); i++) {
      if (vertical ? this.solid(i * TILE, edge) : this.solid(edge, i * TILE))
        return true;
    }
    return false;
  }
  // Trout(FFBB) ignores the size byte (2). SetDefaults uses size_x=3,
  // size_y=1 and HEALTHS[size_x-1]. Keep the spawn byte for the APK.
  troutFits(x, y) {
    if (y < 0 || y + bodySize(1) > PIXELS) return false;
    for (let i = tile(x); i < Math.ceil((x + bodySize(3)) / TILE); i++) {
      for (let j = tile(y); j < Math.ceil((y + bodySize(1)) / TILE); j++) {
        if (this.world.terrain.get(i, j, true) !== WATER) return false;
      }
    }
    return true;
  }
  stockFits(x, y, size) {
    const span = bodySize(size);
    if (!this.blocked(y - 1, x, span, true)) return false;
    for (let row = tile(y); row < Math.ceil((y + span) / TILE); row++) {
      if (this.blocked(row * TILE, x, span, true)) return false;
    }
    return true;
  }
  // Both normal locomotion and damage resolve the same rectangle, Y first.
  landStep(m, h) {
    h.wall = false;
    h.vy = Math.max(-10, h.vy - 0.55);
    const top = h.vy > 0;
    const edge = m.y + h.vy + (top ? h.height : 0);
    h.grounded = false;
    if (this.blocked(edge, m.x, h.width, true)) {
      h.grounded = !top;
      const boundary = top
        ? tile(edge) * TILE - h.height
        : (tile(edge) + 1) * TILE;
      // A pre-existing overlap (e.g. a newly placed block) must not warp a mob.
      m.y = top ? Math.max(m.y, boundary) : Math.min(m.y, boundary);
      h.vy = 0;
    } else m.y += h.vy;
    const right = h.vx > 0;
    const side = m.x + h.vx + (right ? h.width : 0);
    if (h.vx && this.blocked(side, m.y, h.height, false)) {
      const boundary = right
        ? tile(side) * TILE - h.width
        : (tile(side) + 1) * TILE;
      m.x = wrap(right ? Math.max(m.x, boundary) : Math.min(m.x, boundary));
      h.wall = true;
      h.vx = 0;
    } else m.x = wrap(m.x + h.vx);
  }
  // LiveStock.UpdateDecisions. The APK sets DISABLE_EATING_GRASS: play
  // the grazing animation, but never remove the supporting grass tile.
  stockDecision(m, w) {
    if (m.health < healthFor(m.type, m.size)) {
      m.state = 1;
      if ((w.turn -= STEP_MS) < 0) {
        w.turn = 1000 + Math.random() * 9000;
        if (Math.random() < 1 / 5) m.dir = -m.dir;
      }
    } else if (m.state === 0) {
      if ((w.eat -= STEP_MS) < 0) {
        m.state = 1;
        w.eat = 5000;
      }
    } else if ((w.search -= STEP_MS) < 0) {
      w.search = 1000 + Math.random() * 4000;
      const x = m.x + (m.dir < 0 ? TILE / 2 : w.width - TILE / 2);
      if (
        m.y >= TILE / 2 &&
        this.world.terrain.get(tile(x), tile(m.y - TILE / 2), true) === -126
      )
        m.state = 0;
      else if (Math.random() < 1 / 3) m.dir = -m.dir;
    }
  }
  walkStock(m, dt) {
    const w = (m.walk ??= {
      width: bodySize(m.size),
      height: bodySize(m.size),
      vx: 0,
      vy: (m.vy * STEP_MS) / 1000,
      grounded: !m.vy && this.blocked(m.y - 1, m.x, bodySize(m.size), true),
      elapsed: 0,
      search: 5000,
      eat: 5000,
      turn: 1000,
    });
    w.elapsed += dt * 1000;
    while (w.elapsed >= STEP_MS) {
      w.elapsed -= STEP_MS;
      this.stockDecision(m, w);
      // ObjectPhysical20: sneak halves the 1 px burst and 2.5 px cap.
      if (m.state === 1) {
        if (w.wall && w.grounded) w.vy = 10;
        if (w.input !== m.dir) w.vx = m.dir * 0.5;
        else w.vx = clamp(w.vx + m.dir * (w.grounded ? 0.1 : 1), -1.25, 1.25);
        w.input = m.dir;
      } else {
        w.input = 0;
        w.vx *= w.grounded ? 0.5 : 0.8;
        if (Math.abs(w.vx) < 1) w.vx = 0;
      }
      this.landStep(m, w);
    }
    m.vy = (w.vy * 1000) / STEP_MS;
  }
  stepHit(m, now) {
    const h = m.hit;
    // PhysicalRectangle20.UpdatePhysicsNoLag: process input/friction, apply
    // gravity, resolve Y, then X. Stop exactly at the first tile boundary.
    while (h.stepAt + STEP_MS <= Math.min(now, h.motionUntil)) {
      h.stepAt += STEP_MS;
      if (m.group === STOCK) m.state = 1;
      h.vx *= h.grounded ? 0.5 : 0.8;
      if (Math.abs(h.vx) < 1) h.vx = 0;
      this.landStep(m, h);
    }
    m.vy = (h.vy * 1000) / STEP_MS;
    // A late re-hit refreshes the impulse, not the stun clock.
    if (now > h.stunUntil && m.group === ENEMY) m.state = 0;
    if (now > h.motionUntil) m.hit = null;
  }
  damage(p, { type, id, damage, dir }) {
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
    if (damage === -1 && m.group === STOCK && !m.sheared) {
      if (!p.bag.has(item([65, 62, 131][m.type - SHEEP]))) return;
      if (m.type === SHEEP + 1 && !p.bag.spend(item(62))) return;
      m.sheared = now;

      this.drop(m.x, m.y, item([66, 122, 134][m.type - SHEEP]));
    } else if (damage > 0 && damage <= 32767)
      m.health = Math.max(0, m.health - damage);
    else return;
    if (m.hit && damage > 0) this.stepHit(m, now);
    m.hitAt = now + 200;
    if (!m.health) m.state = 3;
    else if (damage > 0)
      this.knockBack(m, hitDirection(m, p.profile, dir), now);
    this.world.broadcast(m.group + 'UpdateTCP', this.stats(m));
    if (!m.health) {
      this.removeMob(m);
      // Enemy.DROPS and DROPS_GOLD: upper gold bound is exclusive.
      const amount = m.group === ENEMY ? [1, 5, 10][m.size - 1] : 1;
      this.drop(m.x, m.y, item(loot.get(m.type)), amount);
      if (m.group === ENEMY) {
        const upper = [5, 10, 20][m.size - 1];
        this.drop(
          m.x + 8,
          m.y,
          item(160),
          amount + Math.floor(Math.random() * (upper - amount)),
        );
      } else if (m.type === SHEEP && !m.sheared)
        this.drop(m.x + 8, m.y, item(67));
    }
  }
  receive(p, kind, d) {
    if (kind === 'BugRemove') {
      const bug = this.bugs.get(d.id);
      if (!bug || distance(bug, p.profile) > 2 * TILE + 48) return;
      if (d.reason === -127) {
        if (
          !p.bag.has(item(87)) ||
          !p.bag.exchange([], [[item(bug.type === -128 ? 88 : 89), 1]])
        )
          return;
      } else if (d.reason !== -125) return;
      this.bugs.delete(d.id);
      this.world.broadcast(
        kind,
        { id: d.id, reason: d.reason === -125 ? -125 : -127 },
        p,
      );
      return;
    }
    if (kind === 'MobDamage' && d.type === 2) {
      const fish = this.fish.get(d.id);
      if (
        !fish ||
        distance(fish, p.profile) > 640 ||
        !Number.isInteger(d.damage) ||
        d.damage <= 0 ||
        d.damage > 32767
      )
        return;
      const health = Math.max(0, fish.stateHealth - d.damage);
      // Trout.Damage uses a short upward swim, not the land impulse.
      if (health) {
        fish.state = HIT;
        fish.hitDir = hitDirection(fish, p.profile, d.dir);
        fish.hitUntil = Date.now() + 1000;
        if (this.troutFits(fish.x, fish.y + 1)) fish.y++;
      }
      this.world.broadcast('TroutUpdateTCP', {
        id_entity: d.id,
        state: health ? fish.state : 3,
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
      d.y >= 0 &&
      d.y < PIXELS &&
      distance(p.profile, d) < 160 &&
      Number.isInteger(d.vel_init) &&
      stackSize(d.count) &&
      p.bag.spend(d.item_type, d.count)
    )
      this.drop(d.x, d.y, d.item_type, d.count, clamp(d.vel_init, -240, 240));
  }
  // Packet velocity is pixels per 20 ms physics step, not pixels per second.
  // Simulate the same deceleration between Worker ticks so pickup checks use
  // the scattered positions. Keep integer coordinates for late-join packets.
  stepScatter(d, now) {
    const b = d.packet;
    const size = TILE * 0.8;
    const steps = Math.min(10, Math.floor((now - d.stepAt) / 20));
    if (steps <= 0) return;
    d.stepAt = now - ((now - d.stepAt) % 20);
    let x = d.x ?? b.x,
      y = d.y ?? b.y;
    for (let i = 0; i < steps; i++) {
      d.vx *= d.grounded ? 0.5 : 0.8;
      if (Math.abs(d.vx) < 0.1) d.vx = 0;
      d.vy = Math.max(-10, d.vy - 0.55);
      const edge = y + d.vy + (d.vy > 0 ? size : 0);
      d.grounded = false;
      if (this.solid(x, edge) || this.solid(x + size, edge)) {
        d.grounded = d.vy < 0;
        y = d.grounded ? (tile(edge) + 1) * TILE : tile(edge) * TILE - size;
        d.vy = 0;
      } else y += d.vy;
      const side = x + d.vx + (d.vx > 0 ? size : 0);
      if (this.solid(side, y) || this.solid(side, y + size)) d.vx = 0;
      x = wrap(x + d.vx);
      if (d.grounded && !d.vx) break;
    }
    d.x = x;
    d.y = y;
    b.x = wrap(Math.round(x));
    b.y = Math.round(y);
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
  moveMob(m, alive, target, dt, now) {
    const ox = m.x;
    const tar = m.group === ENEMY && m.type !== BAT;
    const attacking = tar && alive.some((p) => tarInReach(m, p));
    const chase = m.group === ENEMY && target && distance(target, m) < 650;
    const dx = chase
      ? deltaX(target.x, m.x)
      : Math.sin(now / 3000 + m.id * 5) * 80;
    const speed = attacking ? 0 : chase ? (tar ? 100 : 88) : 32;
    if (Math.abs(dx) > 5) m.dir = dx > 0 ? 1 : -1;
    const x = wrap(m.x + clamp(dx, -speed * dt, speed * dt));
    if (m.type === BAT && target) {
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
    } else if (m.type !== BAT) {
      if (
        !attacking &&
        m.vy === 0 &&
        this.solid(m.x + 8, m.y - 1) &&
        (this.solid(x + 8, m.y) || (chase && target.y > m.y + TILE))
      )
        m.vy = 310;
      if (!this.solid(x + 8, m.y)) m.x = x;
      this.fall(m, m, dt);
    }
    // State 0 explicitly switches back to idle. Movement codes 1/2 don't
    // stop a looping tar attack. Bats use their own client contact timer.
    if (tar) m.state = alive.some((p) => tarInReach(m, p)) ? ATTACK : 0;
    else m.state = m.vy > 0 ? 2 : m.x !== ox ? 1 : 0;
  }
  tick(now) {
    const players = this.world.online;
    if (!players.length) return;
    const dt = clamp((now - this.last) / 1000, 0, 0.15);
    this.last = now;
    for (const p of players) this.populate(p, now);
    for (const [id, bug] of this.bugs)
      if (!players.some((p) => inRange(p.profile, bug))) {
        this.bugs.delete(id);
        this.world.broadcast('BugRemove', { id, reason: -128 });
      }
    for (const [id, fish] of this.fish) {
      if (!players.some((p) => inRange(p.profile, fish))) {
        this.fish.delete(id);
        this.world.broadcast('TroutRemoved', { id_byte: id });
        continue;
      }
      if (fish.state === HIT && now >= fish.hitUntil) {
        fish.state = 1;
        this.world.broadcast('TroutUpdateTCP', {
          id_entity: id,
          state: fish.state,
          health: fish.stateHealth,
        });
      }
      if (fish.state === HIT && this.troutFits(fish.x, fish.y + dt * 30))
        fish.y += dt * 30;
      const dir =
        fish.state === HIT
          ? fish.hitDir
          : Math.cos(now / 3000 + id) > 0
            ? 1
            : -1;
      const x = wrap(fish.x + dir * 30 * dt);
      if (this.troutFits(x, fish.y)) fish.x = x;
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
      if (d.scattered) this.stepScatter(d, now);
      else {
        const x = wrap(Math.round(b.x + d.vx * dt));
        if (!this.solid(x, b.y)) b.x = x;
        this.fall(b, d, dt);
        d.vx *= d.vy === 0 ? 0.3 : 0.94;
      }
      if (now >= d.ready) {
        // A full bag must not prevent the next nearby player picking it up.
        for (const p of players)
          if (
            !p.dead &&
            Math.abs(deltaX(p.profile.x, b.x)) <= 90 &&
            Math.abs(p.profile.y + 20 - b.y) <= 105 &&
            this.removeDrop(id, p)
          )
            break;
      }
    }
    const alive = players.filter((p) => !p.dead).map((p) => p.profile);
    for (const m of this.mobs.values()) {
      const target = alive.reduce(
        (a, b) => (!a || distance(b, m) < distance(a, m) ? b : a),
        null,
      );
      if (!players.some((p) => inRange(p.profile, m))) {
        this.removeMob(m);
        continue;
      }
      const prev = m.state,
        oldDir = m.dir,
        ox = m.x,
        oy = m.y;
      if (m.hit) {
        this.stepHit(m, now);
        // A tar can attack again even if a second launch is still in flight.
        if (
          m.group === ENEMY &&
          m.type !== BAT &&
          m.state !== STUNNED &&
          alive.some((p) => tarInReach(m, p))
        )
          m.state = ATTACK;
      } else if (m.group === STOCK) this.walkStock(m, dt);
      else this.moveMob(m, alive, target, dt, now);
      const regrow = m.sheared && now - m.sheared >= 30000;
      if (regrow) m.sheared = 0;
      if (prev !== m.state || regrow)
        this.world.broadcast(m.group + 'UpdateTCP', this.stats(m));
      if (ox !== m.x || oy !== m.y || oldDir !== m.dir)
        this.world.broadcast(m.group + 'UpdateUDP', {
          id_entity: m.id,
          x: m.x,
          y: m.y,
          dir: m.dir,
        });
    }
  }
}
