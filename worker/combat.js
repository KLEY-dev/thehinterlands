import { item } from './objects.js';
import { distance, PIXELS } from './terrain.js';

const PVP = -126;
// items.bin: wooden bolt, stone bolt, pistol bullet. PlayerNew sends damage
// before ProjectileRemove, without attaching the projectile ID to the hit.
const ammo = new Map([
  [item(118), 10],
  [item(119), 20],
  [item(130), 40],
]);
const short = (n) => Number.isInteger(n) && n >= -32768 && n <= 32767;
const increment = (n) => Math.min(32767, n + 1);

export function cleanShots(world, p, now) {
  for (const [id, shot] of p.shots) {
    if (shot.expires > now) continue;
    p.shots.delete(id);
    // GameInstance removes missed shots on the host. Without a host physics
    // loop, bound their lifetime and clear them before reusing an owner ID.
    world.broadcast('ProjectileRemove', { owner_id: p.id, id });
  }
}

export function projectile(world, p, kind, d) {
  const { id, x, y, type, angle, power } = d;
  if (!short(id)) return;
  if (kind === 'ProjectileRemove') {
    if (p.shots.delete(id)) world.broadcast(kind, { owner_id: p.id, id }, p);
    return;
  }
  if (
    p.dead ||
    !ammo.has(type) ||
    !short(angle) ||
    power !== 127 ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    y < 0 ||
    y >= PIXELS ||
    distance(d, p.profile) > 300 ||
    p.shots.has(id) ||
    p.shots.size >= 64 ||
    !p.bag.spend(type)
  )
    return;
  p.shots.set(id, {
    x,
    y,
    damage: ammo.get(type),
    expires: Date.now() + 10000,
  });
  world.broadcast(kind, { owner_id: p.id, id, x, y, type, angle, power }, p);
}

export function hit(world, p, kind, d) {
  const target = world.online.find((other) => other.id === d.id);
  if (!target || target === p || p.dead || target.dead) return;
  const range = distance(p.profile, target.profile);
  if (kind === 'PlayerPushed') {
    // Physical contact is independent of team membership in PlayerNew.
    if (
      range <= 160 &&
      Number.isInteger(d.pushed_x) &&
      Math.abs(d.pushed_x) === 6
    )
      target.send(kind, { id: target.id, pushed_x: d.pushed_x });
    return;
  }
  const a = p.profile.team,
    b = target.profile.team;
  // NONE (0) is free-for-all, NEUTRAL (1) opts out in both directions.
  if (
    a === 1 ||
    b === 1 ||
    (a !== 0 && a === b) ||
    !short(d.damage) ||
    d.damage <= 0 ||
    (d.dir !== 1 && d.dir !== -1)
  )
    return;
  const now = Date.now();
  if (range > 256) {
    const shot = [...p.shots.values()].find(
      (s) =>
        !s.used &&
        s.expires > now &&
        s.damage === d.damage &&
        distance(s, target.profile) <= 2880,
    );
    if (!shot) return;
    shot.used = true;
  }
  // The target's game applies its own block list, invincibility, shield,
  // armor and potions. Only it can report which hit actually killed it.
  target.hits.set(p.id, { source: p, at: now });
  target.send(kind, {
    id: target.id,
    damage: d.damage,
    dir: d.dir,
    id_damager: p.id,
  });
}

// The mobile chat normally handles /kill locally. A raw chat command has
// no local death prediction, so send both the HP transition and death back.
export function killSelf(world, p) {
  if (p.dead) return;
  p.stats = { breath: 100, hunger: 100, ...p.stats, id: p.id, health: 0 };
  world.broadcast('PlayerStats', p.stats);
  const death = { id: p.id, cause_of_death: -122, id_damager: 0 };
  p.send('PlayerDied', death);
  died(world, p, death);
}

export function died(world, p, d) {
  const cause = d.cause_of_death;
  if (p.dead || !Number.isInteger(cause) || cause < -128 || cause > -122)
    return;
  const now = Date.now();
  const hit = cause === PVP && p.hits.get(d.id_damager);
  const killer =
    hit && now - hit.at <= 10000 && world.sessions.has(hit.source)
      ? hit.source
      : null;
  p.hits.clear();
  p.dead = true;
  p.profile.deaths = increment(p.profile.deaths);
  if (killer) killer.profile.kills = increment(killer.profile.kills);
  if (p.stats) p.stats.health = 0;
  // The victim already handled or received PlayerDied. An echo double-counts it.
  world.broadcast(
    'PlayerDied',
    { id: p.id, cause_of_death: cause, id_damager: killer?.id ?? 0 },
    p,
  );
  p.chest = null;
  p.respawn = world.spawnPoint(p);
  world.save(p); // Logging out on the death screen cannot save the corpse position.
  p.send('PlayerPosInitial', p.respawn);
  p.bag.spill();
}
