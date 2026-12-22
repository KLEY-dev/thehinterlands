import { beds } from './objects.js';
import { hit, died, projectile } from './combat.js';
const signed = (n, max = 128) => Number.isInteger(n) && n >= -max && n < max;
// Never accept an originator ID from the network. Damage target IDs and PM
// recipients, on the other hand, must refer to another currently online player.
export function action(world, p, kind, d) {
  const { id } = p;
  switch (kind) {
    case 'ItemHeldChanged': {
      return p.bag.command({
        op: 'equip',
        a: d.armor_pos === -1 ? 27 : d.armor_pos,
        b: d.item_held,
      });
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
        if (health > 0 && p.dead) {
          const spawn = p.respawn;
          p.dead = false;
          p.respawn = null;
          world.move(p, spawn, Date.now());
          world.save(p);
          p.bag.sync();
        }
        world.broadcast(kind, p.stats, p);
      }
      break;
    }
    case 'PlayerBuff':
      if (signed(d.type) && d.type <= -121) {
        if (d.type === -122 || d.type === -121) return;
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
