import { beds, validItem, NOTHING } from './objects.js';
import { hit, died, projectile } from './combat.js';
const signed = (n, max = 128) => Number.isInteger(n) && n >= -max && n < max;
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
      if (signed(breath) && signed(hunger) && signed(health, 32768)) {
        // Damage() sends stats before clamping a lethal hit to zero.
        p.stats = { id, breath, health: Math.max(0, health), hunger };
        if (health > 0) p.dead = false;
        world.broadcast(kind, p.stats, p);
      }
      break;
    }
    case 'PlayerBuff':
      if (signed(d.type) && d.type <= -121) {
        if (d.type === -122 || d.type === -121) profile.wings_equipped = d.type;
        world.broadcast(kind, { char_id: id, type: d.type }, p);
      }
      break;
    case 'PlayerDied':
      return died(world, p, d);
    case 'PlayerPushed':
    case 'PlayerPVPDamage':
      return hit(world, p, kind, d);
    case 'ProjectileSpawn':
    case 'ProjectileRemove':
      return projectile(world, p, kind, d);
    case 'SpawnSet': {
      if (!Number.isSafeInteger(d.bed_id)) return;
      const [bed] = world.sql.exec(
        'SELECT x,y,type FROM fixtures WHERE id=?',
        d.bed_id,
      );
      if (!bed || !beds.has(bed.type) || !world.canUse(p, bed.x, bed.y)) return;
      p.bed = d.bed_id;
      world.sql.exec('INSERT OR REPLACE INTO beds VALUES(?,?)', p.key, p.bed);
      p.send('PlayerPosInitial', { x: bed.x, y: bed.y });
      break;
    }
    case 'TimeSet':
      if (Number.isInteger(d.new_time) && d.new_time >= 0 && d.new_time < 24) {
        world.saveClock(d.new_time * 60);
        world.broadcast('ServerTime', { time_mins: d.new_time * 60 });
      }
      break;
  }
}
