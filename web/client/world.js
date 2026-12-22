// Cloud-4 uses lower-left pixel coordinates. Store the two x-wrapped layers
// separately; empty terrain and a chunk we haven't received are not the same.
export const side = 704,
  span = side * 32,
  air = -128,
  wrap = (x) => ((x % span) + span) % span,
  delta = (x, y) => wrap(x - y + span / 2) - span / 2,
  tile = (x) => Math.floor(x / 32);
export const materials = [
  0, 1, 1, 2, 13, 14, 15, 22, 3, 4, 5, 6, 7, 52, 53, 54, 55, 56, 90, 91, 92, 93,
  94, 95, 96, 97, 98, 99, 111, 112, 124, 125, 126, 127, 128, 21, 186,
];
export function createWorld() {
  const fg = new Int8Array(side * side).fill(air),
    bg = fg.slice(),
    loaded = new Set();
  const trees = new Map(),
    fixtures = new Map(),
    drops = new Map(),
    actors = new Map(),
    claims = new Map();
  const index = (x, y) => tile(wrap(x)) + tile(y) * side;
  function get(x, y, front = true) {
    return (front ? fg : bg)[index(x, y)] ?? air;
  }
  function put(x, y, v, front = true) {
    (front ? fg : bg)[index(x, y)] = v;
  }
  function solid(x, y) {
    if (
      y < 0 ||
      y >= span ||
      !loaded.has(Math.floor(wrap(x) / 1408) + 16 * Math.floor(y / 1408))
    )
      return true;
    return ![air, -100, -99, -121].includes(get(x, y));
  }
  function blocked(x, y) {
    for (let i = tile(x); i <= tile(x + 47.99); i++)
      for (let j = tile(y); j <= tile(y + 86.39); j++)
        if (solid(i * 32, j * 32)) return true;
    for (const f of fixtures.values())
      if (
        f.type === -32748 &&
        !f.open &&
        delta(x, f.x) > -48 &&
        delta(x, f.x) < 32 &&
        y + 86.4 > f.y &&
        y < f.y + 96
      )
        return true;
    return false;
  }
  function update(k, d) {
    const { x, y, id, type } = d,
      key = d.y_tile * side + d.x_tile;
    switch (k) {
      case 'QuadWithRects':
        for (const r of d.rectangles)
          for (let j = 0; j < r.height; j += 32)
            for (let i = 0; i < r.width; i += 32)
              put(r.x + i, r.y + j, r.material_type, d.is_fg);
        if (d.last_for_quad) loaded.add(d.quad_min_x + 16 * d.quad_min_y);
        break;
      case 'TileSetTypeFG':
      case 'TileSetTypeBG':
        put(x, y, type, k.endsWith('FG'));
        break;
      case 'TileFGToBG':
      case 'TileBGToFG': {
        const front = k === 'TileFGToBG';
        put(x, y, get(x, y, front), !front);
        put(x, y, air, front);
        break;
      }
      case 'OwnedQuadNetwork':
        claims.set(d.x_pos + d.y_pos * 16, d.owner_name);
        break;
      case 'TreeNetwork':
        trees.set(key, d);
        break;
      case 'TreeUpdate':
        Object.assign(trees.get(key) || {}, d);
        break;
      case 'TreeRemove':
        trees.delete(key);
        break;
      case 'ItemPlaceInWorld':
        fixtures.set(id, d);
        break;
      case 'DoorInteract':
        Object.assign(fixtures.get(id) || {}, d);
        break;
      case 'WorldItemRemove':
        fixtures.delete(id);
        break;
      case 'CollectableSpawn':
        drops.set(d.collectable_id, {
          ...d,
          vx: d.vel_init,
          vy: Math.abs(d.vel_init) / 2,
        });
        break;
      case 'CollectableRemoved':
      case 'CollectableCollected':
        drops.delete(d.collectable_id);
        break;
      case 'ItemHeldChanged':
        if (d.armor_pos === -1)
          Object.assign(actors.get('Player' + d.player_id) || {}, {
            tool: d.item_held + 32768,
          });
        break;
      case 'PlayerDisconnect':
        actors.delete('Player' + d.player_id);
        break;
      default: {
        const match = k.match(
          /^(Enemy|LiveStock|Trout|NPC|Player)(Initial|Spawned|UpdateUDP|UpdateTCP|Removed|Stats)$/,
        );
        if (!match) return;
        const [, group, op] = match,
          n =
            id ??
            d.id_entity ??
            d.id_player ??
            d.id_byte ??
            d.enemy_id ??
            d.id_npc,
          ref = group + n;
        if (op === 'Removed') actors.delete(ref);
        else if (op === 'Initial' || op === 'Spawned') {
          const fish = group === 'Trout',
            bat = type === -32767,
            animal = group === 'LiveStock',
            size = d.size * 35.2;
          const w = fish ? 105.6 : bat ? size / 2 : size || 48,
            h = fish ? 35.2 : animal || bat ? size : size * 0.8 || 86.4;
          actors.set(ref, {
            ...d,
            id: n,
            group,
            w,
            h,
            dir: 1,
            rx: x,
            ry: y,
            monster: group === 'Enemy',
            target: group === 'Enemy' ? 0 : animal ? 1 : fish ? 2 : null,
          });
        } else {
          const a = actors.get(ref);
          if (!a) return;
          if (op === 'UpdateUDP') {
            if (a.x !== x) a.walk = performance.now() + 110;
            Object.assign(a, { x, y, dir: d.dir });
          } else if (d.health != null) {
            if (d.health < a.health) a.flash = performance.now() + 160;
            a.health = d.health;
            a.max = Math.max(a.max || 0, d.health);
            a.state = d.state;
          }
        }
      }
    }
  }
  return {
    get,
    put,
    blocked,
    solid,
    update,
    trees,
    fixtures,
    drops,
    actors,
    claims,
  };
}
