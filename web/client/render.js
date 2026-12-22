import { delta, tile, air, materials } from './world.js';
const { atlas, items } = await (await fetch('/client/data.json')).json();
export { items };
const pages = await Promise.all(
  [0, 1].map(async (i) => {
    const image = new Image();
    image.src = `/client/${i}.png`;
    await image.decode();
    return image;
  }),
);
const tiles = [
  '',
  'dirt_C',
  'grass_T',
  'stone_C',
  'wood_C',
  'wood_poplar_C',
  'wood_walnut_C',
  'torch',
  'ore_copper_C',
  'ore_iron_C',
  'ore_silver_C',
  'ore_gold_C',
  'ore_diamond_C',
  'tree_C',
  'tree_poplar_C',
  'tree_walnut_C',
  'sand_C',
  'glass_C',
  ...Array(5).fill('stone_brick_C'),
  ...Array(5).fill('carpet_C'),
  'water_C',
  'lava_C',
  ...Array(5).fill('glass_C'),
  'item_wood_platform',
  'ladder',
];
function sprite(c, name, x, y, w, h, crop = 1) {
  const [p, s, t, a, b] = atlas[name] || atlas.inventory_box;
  c.drawImage(pages[p], s, t, a, b * crop, Math.round(x), Math.round(y), w, h);
}
export const label = (n) => items[n]?.[0].replaceAll('_', ' ') || 'Item';
function item(n) {
  const key = items[n]?.[0];
  return (
    {
      13: 'item_wood',
      19: 'item_crafting_table',
      20: 'item_door_closed_wood',
      21: 'item_wood_platform',
      60: 'item_chest',
      63: 'bottle_health_sm',
      64: 'bottle_health_lg',
      70: 'tree_cherry_fruit',
      71: 'tree_poplar_fruit',
      72: 'tree_walnut_fruit',
      139: 'm_foot_dress_shoes',
      140: 'm_chest_under_shirt',
      141: 'm_thigh_dress_pants',
      160: 'gold_coin',
    }[n] ||
    [key, 'item_' + key, key + '_C'].find((k) => atlas[k]) ||
    tiles[materials.indexOf(n)] ||
    'icon_everything'
  );
}
export function icon(n) {
  const el = document.createElement('canvas');
  el.width = el.height = 39;
  sprite(el.getContext('2d'), item(n), 0, 0, 39, 39);
  return el;
}
// A small jointed pixel sprite: animate legs, scarf and held tool separately.
const body = [
  '   k  kk    k   ',
  '  kbkkbbkkkkbk  ',
  '  kbbbbboobbbk  ',
  ' kkboobbobboobkk',
  'kbbbboobbbbbbkk ',
  ' kbbbbbkkbbkkk  ',
  ' kbbbkksfkkffk  ',
  '  kbbksffffffk  ',
  '  kbksffkfkkfk  ',
  '   kkfffkfkkfk  ',
  '   kksfffffffsk ',
  '    kkssffffsk  ',
  '   krrrkkkkkk   ',
  '  kkrrrrrrrk    ',
  ' kbbkttttttk    ',
  ' kobkttctttk    ',
  ' kbbktcccttk    ',
  ' kbbkttctttk    ',
  '  kkkooooook    ',
  '    kbbbybbk    ',
  '    kkddddkk    ',
];
function person(c, a, t, held) {
  const moving = a.walk > t,
    step = moving ? Math.round(Math.sin(t / 70) * 2) : 0,
    npc = a.group === 'NPC';
  const colors = {
    k: '#241b28',
    b: '#6e3724',
    o: '#b9672c',
    s: '#dc854f',
    f: '#ffcf82',
    r: npc ? '#ffbc34' : '#ea3b23',
    t: npc ? ['#7b529f', '#498044', '#8f5342'][Math.abs(a.id) % 3] : '#147580',
    c: npc ? '#ffee99' : '#35c3b6',
    y: '#ffd654',
    d: '#36304a',
  };
  c.save();
  c.scale(3, 3);
  c.translate(-8, -29);
  const rect = (k, x, y, w, h) => {
    c.fillStyle = colors[k];
    c.fillRect(x, y, w, h);
  };
  for (const i of [-1, 1]) {
    const x = 6 + i * (2 + step),
      y = i * step > 0 ? 18 : 20;
    rect('k', x, y, 5, 9);
    rect('d', x + 1, y, 3, 6);
    rect('b', x + 1, y + 6, 4, 2);
    rect('k', x, y + 8, 6, 1);
  }
  c.translate(0, moving ? -Math.abs(step) * 0.5 : 0);
  rect('k', -4, 13, 10, 3);
  rect('r', -3, 13, 10, 2);
  rect('r', -6, 14 + Math.round(Math.sin(t / 180)), 4, 2);
  body.forEach((row, y) => {
    for (let x = 0; x < row.length; x++)
      if (row[x] !== ' ') rect(row[x], x, y, 1, 1);
  });
  const swing = a.swing > t;
  rect('k', 6, 14, 4, 6);
  rect('c', 7, 15, 2, 3);
  rect('f', 7, 18, 2, 2);
  if (held) {
    c.translate(14, 19);
    c.rotate(swing ? 1.24 : 0.38);
    sprite(c, item(held), -5, -11, 12, 12);
  }
  c.restore();
}
export function renderer(canvas, world, me) {
  const c = canvas.getContext('2d', { alpha: false });
  let width, height, scale;
  function resize() {
    scale = Math.max(0.66, Math.min(2, innerHeight / 620, innerWidth / 550));
    canvas.width = width = Math.round(innerWidth / scale);
    canvas.height = height = Math.round(innerHeight / scale);
    c.imageSmoothingEnabled = false;
  }
  const X = (x) => Math.round(width / 2 + delta(x, me.x + 24)),
    Y = (y) => Math.round(height * 0.57 + me.y - y);
  function point(e) {
    return {
      x: (e.clientX / innerWidth - 0.5) * width + me.x + 24,
      y: me.y + (0.57 - e.clientY / innerHeight) * height,
    };
  }
  function text(s, x, y, color) {
    c.font = '21px Jersey';
    c.textAlign = 'center';
    c.lineWidth = 4;
    c.strokeStyle = '#10182b';
    c.strokeText(s, x, y);
    c.fillStyle = color;
    c.fillText(s, x, y);
  }
  function actor(a, t) {
    if (a !== me) {
      const dx = delta(a.x, a.rx),
        dy = a.y - a.ry;
      a.rx += Math.abs(dx) > 50 ? dx : dx * 0.4;
      a.ry += Math.abs(dy) > 70 ? dy : dy * 0.4;
    }
    const x = X((a === me ? a.x : a.rx) + a.w / 2),
      y = Y(a === me ? a.y : a.ry);
    if (x < -120 || x > width + 120 || y < 0 || y > height + 120) return;
    const human = a.target == null;
    c.save();
    c.translate(x, y);
    c.scale(a.dir < 0 ? -1 : 1, 1);
    if (a.flash > t) c.globalAlpha = 0.55;
    if (human) person(c, a, t, a.tool);
    else if (a.target === 2) sprite(c, 'trout_body', -53, -35, 106, 35);
    else {
      const name = a.monster
        ? a.type === -32767
          ? 'bat'
          : 'tar'
        : ['sheep', 'cow', 'chicken'][a.type + 128];
      const h =
        a.h +
        (a.walk > t ? Math.sin(t / 75) * 4 : 0) +
        (a.state === 8 ? Math.sin(t / 60) * 7 : 0);
      if (!a.monster) c.scale(-1, 1);
      sprite(c, 'pet_' + name, -a.w / 2, -h, a.w, h, 0.68);
    }
    c.restore();
    if (a.name || a.group === 'NPC')
      text(a.name || 'Merchant', x, y - 96, a === me ? '#ffe688' : '#fff');
    if (a.health > 0 && a.health < a.max) {
      c.fillStyle = '#441c2a';
      c.fillRect(x - 22, y - a.h - 12, 44, 5);
      c.fillStyle = '#ed5247';
      c.fillRect(x - 22, y - a.h - 12, (44 * a.health) / a.max, 5);
    }
  }
  function draw(t, minute, aim) {
    const night = minute < 360 || minute > 1080;
    const sky = c.createLinearGradient(0, 0, 0, height * 0.7);
    sky.addColorStop(0, night ? '#162041' : '#388dda');
    sky.addColorStop(1, night ? '#674573' : '#d0f6ff');
    c.fillStyle = sky;
    c.fillRect(0, 0, width, height);
    sprite(c, night ? 'moon' : 'sun', width * 0.75, height * 0.12, 75, 75);
    c.globalAlpha = 0.78;
    for (let i = 0; i < 6; i++)
      sprite(
        c,
        'cloud',
        ((((i * 391 + t / 90 - me.x * 0.16) % (width + 220)) + width + 220) %
          (width + 220)) -
          180,
        height * (0.06 + (i % 3) * 0.09),
        160,
        65,
      );
    const mountainWidth = Math.round(height * 1.58);
    for (
      let x = -((me.x * 0.18) % mountainWidth);
      x < width;
      x += mountainWidth
    )
      sprite(
        c,
        'BG_mountains',
        x,
        height * 0.2,
        mountainWidth + 1,
        height * 0.81,
      );
    c.globalAlpha = 1;
    for (let i = tile(me.x - width / 2); i <= tile(me.x + width / 2) + 1; i++)
      for (
        let j = tile(me.y - height * 0.43);
        j <= tile(me.y + height * 0.57);
        j++
      ) {
        const x = i * 32,
          y = j * 32,
          l = X(x),
          top = Y(y) - 32,
          fg = world.get(x, y),
          bg = world.get(x, y, false);
        if (bg !== air && (fg === air || fg === -126 || fg === -121)) {
          sprite(c, tiles[bg + 128], l, top, 32, 32);
          c.fillStyle = '#10132688';
          c.fillRect(l, top, 32, 32);
        }
        if (fg !== air) {
          if (fg === -100) c.globalAlpha = 0.65;
          if (fg === -126) sprite(c, 'dirt_C', l, top + 10, 32, 22);
          sprite(c, tiles[fg + 128], l, top, 32, 32);
          c.globalAlpha = 1;
        }
      }
    for (const a of world.trees.values()) {
      const x = X(a.x_tile * 32 + 16),
        y = Y(a.y_tile * 32),
        h = a.height_tiles * 32;
      if (x < -160 || x > width + 160 || y < 0 || y > height + h + 150)
        continue;
      if (a.type < 3) {
        sprite(
          c,
          a.type === 2 ? 'walnut_trunk' : 'birch_trunk_B',
          x - 24,
          y - h,
          48,
          h + 3,
        );
        const w = Math.min(248, h * 1.25);
        sprite(
          c,
          a.type === 2 ? 'walnut_top' : 'birch_top',
          x - w / 2,
          y - h - w * 0.52,
          w,
          w,
        );
        for (let i = 0; i < a.fruit_num; i++)
          sprite(
            c,
            item([71, 70, 72][a.type]),
            x + (i % 2 ? 26 : -35),
            y - h + i * 12,
            22,
            22,
          );
      } else if (a.type === 6) {
        sprite(c, 'cactus_trunk', x - 14, y - h, 28, h);
        for (let i = 1; i <= h / 105; i++) {
          c.save();
          c.translate(x, y - i * 90);
          if (i % 2) c.scale(-1, 1);
          sprite(c, 'cactus_arm', 6, -40, 38, 58);
          c.restore();
        }
        if (a.fruit_num) sprite(c, 'cactus_fruit', x - 10, y - h - 12, 22, 22);
      } else sprite(c, 'plant_tomato_stem', x - 16, y - h, 32, h);
    }
    for (const f of world.fixtures.values())
      sprite(
        c,
        f.open ? 'item_door_open_wood' : item(f.type + 32768),
        X(f.x),
        Y(f.y) - (f.type === -32748 ? 96 : 64),
        f.type === -32748 ? 32 : 64,
        f.type === -32748 ? 96 : 64,
      );
    for (const d of world.drops.values())
      sprite(
        c,
        item(d.item_type + 32768),
        X(d.x) - 10,
        Y(d.y) - 23 + Math.sin(t / 190) * 3,
        23,
        23,
      );
    if (night) {
      c.fillStyle = '#11133770';
      c.fillRect(0, 0, width, height);
    }
    for (const a of world.actors.values()) actor(a, t);
    actor(me, t);
    if (aim) {
      c.strokeStyle = '#ffde69';
      c.lineWidth = 2;
      c.strokeRect(X(tile(aim.x) * 32), Y(tile(aim.y) * 32) - 32, 32, 32);
    }
  }
  return { draw, resize, point };
}
