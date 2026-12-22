import { item, validItem, NOTHING } from './objects.js';
import { spawn } from './terrain.js';
const signed = (n, max = 128) => Number.isInteger(n) && n >= -max && n < max;
const nearby = (a, b, limit) => Math.hypot(a.x - b.x, a.y - b.y) <= limit;
// Slots are PlayerNew.ARMOR_* (not the item asset's category numbers).
const equips = {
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

// Never accept an originator ID from the network. Damage target IDs and PM
// recipients, on the other hand, must refer to another currently online player.
export function action(world, p, kind, d) {
  const { id, profile } = p;
  switch (kind) {
    case 'ItemHeldChanged': {
      const { armor_pos, item_held } = d;
      if (
        !signed(armor_pos) ||
        armor_pos < -1 ||
        armor_pos > 26 ||
        (!validItem(item_held) && item_held !== NOTHING)
      )
        return;
      if (equips[armor_pos])
        profile[equips[armor_pos] + '_equipped'] = item_held;
      world.broadcast(kind, { player_id: id, armor_pos, item_held }, p);
      break;
    }
    case 'NetTextPM': {
      const { ids_recepients, text } = d;
      if (
        !Array.isArray(ids_recepients) ||
        typeof text !== 'string' ||
        text.length > 365
      )
        return;
      for (const other of world.online)
        if (other !== p && ids_recepients.includes(other.id))
          other.send(kind, { id, text, ids_recepients: [other.id] });
      break;
    }
    case 'PlayerStats': {
      const { breath, health, hunger } = d;
      if (signed(breath) && signed(hunger) && signed(health, 32768))
        world.broadcast(kind, { id, breath, health, hunger }, p);
      break;
    }
    case 'PlayerBuff':
      if (signed(d.type) && d.type <= -121)
        world.broadcast(kind, { char_id: id, type: d.type }, p);
      break;
    case 'PlayerDied': {
      if (!signed(d.cause_of_death) || d.cause_of_death > -122) return;
      world.broadcast(
        kind,
        {
          id,
          cause_of_death: d.cause_of_death,
          id_damager: p.lastAttacker ?? 0,
        },
        p,
      );
      p.lastAttacker = null;
      const [bed] = world.sql.exec(
        'SELECT x,y FROM fixtures WHERE id=?',
        p.bed ?? -1,
      );
      p.respawn = bed ?? spawn;
      break;
    }
    case 'PlayerPushed':
    case 'PlayerPVPDamage': {
      const target = world.online.find((o) => o.id === d.id);
      if (!target || target === p || !nearby(target.profile, profile, 800))
        return;
      if (kind === 'PlayerPushed') {
        if (signed(d.pushed_x))
          target.send(kind, { id: d.id, pushed_x: d.pushed_x });
      } else if (
        profile.team !== 1 &&
        target.profile.team !== 1 &&
        (!profile.team || profile.team !== target.profile.team) &&
        signed(d.damage, 32768) &&
        d.damage > 0 &&
        signed(d.dir)
      ) {
        target.lastAttacker = id;
        target.send(kind, {
          id: d.id,
          damage: d.damage,
          dir: d.dir,
          id_damager: id,
        });
      }
      break;
    }
    case 'ProjectileSpawn': {
      const { x, y, angle, type, power } = d;
      if (
        !signed(d.id, 32768) ||
        !signed(angle, 32768) ||
        !signed(power) ||
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        !nearby(d, profile, 300) ||
        ![item(118), item(119), item(130)].includes(type)
      )
        return;
      world.broadcast(
        kind,
        { owner_id: id, id: d.id, x, y, type, angle, power },
        p,
      );
      break;
    }
    case 'ProjectileRemove':
      if (signed(d.id, 32768))
        world.broadcast(kind, { owner_id: id, id: d.id }, p);
      break;
    case 'SpawnSet': {
      if (!Number.isSafeInteger(d.bed_id)) return;
      const [bed] = world.sql.exec(
        'SELECT x,y,type FROM fixtures WHERE id=?',
        d.bed_id,
      );
      if (
        !bed ||
        ![59, 100, 101, 102, 103].map(item).includes(bed.type) ||
        !world.canUse(p, bed.x, bed.y)
      )
        return;
      p.bed = d.bed_id;
      world.sql.exec('INSERT OR REPLACE INTO beds VALUES(?,?)', p.key, p.bed);
      p.send('PlayerPosInitial', { x: bed.x, y: bed.y });
      break;
    }
    case 'TimeSet':
      if (Number.isInteger(d.new_time) && d.new_time >= 0 && d.new_time < 24) {
        world.timeOffset =
          d.new_time * 60 - (Math.floor(Date.now() / 1000) % 1440);
        world.broadcast('ServerTime', { time_mins: d.new_time * 60 });
      }
      break;
  }
}
