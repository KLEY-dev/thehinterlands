import { air, createWorld, delta, materials, tile, wrap } from './world.js';
import { renderer, items, label, icon } from './render.js';
const $ = (s) => document.querySelector(s),
  dialog = $('dialog'),
  canvas = $('#view'),
  chat = $('#chat');
const fixtures = [
  19, 20, 57, 58, 59, 60, 100, 101, 102, 103, 131, 182, 183, 184, 185, 187, 194,
  195, 196, 197, 198, 199, 200, 201, 202, 203, 204, 205, 206, 207,
];
const seeds = [17, 16, 18, 86, 83, 81, 114];
const button = (el, title, action) => {
  const b = document.createElement('button');
  b.textContent = title;
  b.onclick = action;
  el.append(b);
  return b;
};
const distance = (a, b) => Math.hypot(delta(a.x, b.x), a.y - b.y);
export function createGame({ id, name, send, sound, help, modal, leave }) {
  const world = createWorld(),
    me = { id, name, w: 48, h: 86.4, dir: 1, tool: 24 },
    view = renderer(canvas, world, me);
  const listeners = new AbortController(),
    on = (el, k, fn) =>
      el.addEventListener(k, fn, { signal: listeners.signal }),
    keys = new Set();
  let home,
    bag = [],
    money = 0,
    slots = [],
    panel,
    chest,
    minute = 720,
    frame,
    last,
    elapsed = 0,
    lastSync = 0,
    health = 100,
    vx = 0,
    vy = 0,
    pointer,
    held = false,
    nextAction = 0,
    immune = 0,
    hintTimer;
  const say = (text) => {
    const el = document.createElement('div');
    el.textContent = text;
    $('#messages').append(el);
    setTimeout(() => el.remove(), 6200);
    if ($('#messages').childElementCount > 4)
      $('#messages').firstChild.remove();
  };
  function hint(text) {
    clearTimeout(hintTimer);
    $('#hint').textContent = text;
    hintTimer = setTimeout(() => ($('#hint').textContent = ''), 1800);
  }
  function stats() {
    send('PlayerStats', { health, breath: 100, hunger: 100 });
    $('#health').textContent = '♥ ' + health + ' / 100';
  }
  function reset() {
    keys.clear();
    held = false;
    pointer = null;
  }
  function die() {
    health = 0;
    stats();
    reset();
    closeChat();
    const content = modal('You died');
    panel = 'death';
    $('#close').hidden = true;
    button(content, 'Respawn', () => {
      if (!home) return;
      health = 100;
      Object.assign(me, home);
      vx = vy = 0;
      immune = performance.now() + 2500;
      stats();
      $('#close').hidden = false;
      dialog.close();
    });
    button(content, 'Leave world', leave);
  }
  function hurt(amount, dir, killer) {
    const now = performance.now();
    if (!health || immune > now) return;
    immune = now + 1050;
    me.flash = now + 300;
    vx = dir * 7;
    vy = 6;
    sound('damage_player_m');
    health = Math.max(0, health - amount);
    if (health) stats();
    else {
      die();
      send('PlayerDied', {
        cause_of_death: killer ? -126 : -122,
        id_damager: killer || 0,
      });
    }
  }
  function count(n) {
    return bag.reduce((sum, s) => sum + (s.n === n ? s.count : 0), 0);
  }
  const command = (op, n, b = 1) => send('BagAction', { op, a: n - 32768, b });
  function select(n) {
    if (!count(n)) return;
    me.tool = n;
    send('ItemHeldChanged', { armor_pos: -1, item_held: n - 32768 });
    hotbar();
    hint(label(n));
  }
  function hotbar() {
    slots = [
      24,
      25,
      ...(count(27) ? [27] : []),
      26,
      ...[
        ...new Set([
          me.tool,
          ...bag.filter((s) => items[s.n][2] === -1).map((s) => s.n),
        ]),
      ].filter((n) => ![24, 25, 26, 27].includes(n) && count(n)),
    ].slice(0, 6);
    const bar = $('#bar');
    bar.replaceChildren();
    slots.forEach((n, i) => {
      const b = button(bar, '', () => select(n));
      b.title = label(n);
      b.setAttribute('aria-label', label(n));
      b.classList.toggle('selected', me.tool === n);
      b.append(icon(n));
      const key = document.createElement('small');
      key.textContent = i + 1;
      b.append(key);
      if (count(n) > 1) {
        const total = document.createElement('b');
        total.textContent = count(n);
        b.append(total);
      }
    });
  }
  function inventory(tab = 'Bag') {
    reset();
    const trade = tab === 'Buy' || tab === 'Sell';
    const content = modal(
      chest
        ? 'Chest · transfer a stack'
        : trade
          ? 'Merchant · ' + money + ' gold'
          : 'Inventory',
    );
    panel = tab;
    const tabs = document.createElement('div'),
      list = document.createElement('div');
    tabs.className = 'tabs';
    list.className = 'list';
    content.append(tabs, list);
    for (const page of chest
      ? ['Take', 'Store']
      : trade
        ? ['Buy', 'Sell']
        : ['Bag', 'Craft'])
      button(tabs, page, () => inventory(page)).classList.toggle(
        'selected',
        page === tab,
      );
    const row = (n, title, action) => {
      const b = button(list, title, action);
      b.prepend(icon(n));
      return b;
    };
    if (trade) {
      if (tab === 'Buy') {
        const stock = [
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
        ];
        for (const n of stock)
          row(n, `${label(n)} · ${items[n][1]} gold`, () =>
            command('buy', n),
          ).disabled = money < items[n][1];
      } else
        for (const { n, count } of bag) {
          if (count === 1 && [24, 25, 26].includes(n)) continue;
          row(
            n,
            `Sell 1 ${label(n)} · ${Math.floor(items[n][1] * 0.3)} gold`,
            () => command('sell', n),
          );
        }
    } else if (tab === 'Craft') {
      const recipes = [];
      items.forEach(([, , , , , station, yieldCount, ...needs], n) => {
        if (!yieldCount || !needs.length) return;
        const ingredients = [];
        let ok = true;
        for (let i = 0; i < needs.length; i += 2) {
          const ing = needs[i],
            qty = needs[i + 1];
          if (
            (ing === 13 ? count(13) + count(14) + count(15) : count(ing)) < qty
          )
            ok = false;
          ingredients.push(qty + ' ' + (ing === 13 ? 'wood' : label(ing)));
        }
        if (station) {
          const f = [0, 19, 57, 58][station];
          ingredients.push('near ' + label(f));
          if (
            ![...world.fixtures.values()].some(
              (a) => a.type + 32768 === f && distance(a, me) <= 512,
            )
          )
            ok = false;
        }
        recipes.push({ n, ingredients, ok, yieldCount });
      });
      for (const { n, ingredients, ok, yieldCount } of recipes.sort(
        (a, b) => b.ok - a.ok,
      )) {
        const b = row(n, '', () => command('craft', n));
        b.disabled = !ok;
        const info = document.createElement('span');
        info.textContent = `${yieldCount} × ${label(n)}`;
        const small = document.createElement('small');
        small.textContent = ingredients.join(' + ');
        info.append(small);
        b.append(info);
      }
    } else if (tab === 'Take') {
      chest.item_nums.forEach((v, i) => {
        const n = v + 32768;
        if (n)
          row(n, `${label(n)} × ${chest.item_count[i]}`, () =>
            transfer('ChestRemoveItem', { chest_pos: i }),
          );
      });
      if (!list.children.length) list.textContent = 'Empty chest';
    } else
      for (const { n, count } of bag) {
        const eat = [7, 8].includes(items[n][3]);
        row(n, `${label(n)} × ${count}${eat && !chest ? ' · Use' : ''}`, () => {
          if (chest)
            return transfer('ChestAddItem', {
              item_num: n - 32768,
              item_count: count,
              chest_pos: 0,
            });
          if (eat) {
            command('use', n);
            health = Math.min(100, health + (n === 64 ? 60 : 18));
            stats();
          } else select(n);
          dialog.close();
        }).classList.toggle('selected', me.tool === n);
      }
  }
  function transfer(kind, d) {
    send(kind, { chest_id: chest.chest_id, ...d });
    send('ChestRequestItems', { chest_id: chest.chest_id });
  }
  function menu() {
    reset();
    const el = modal('World menu');
    panel = 'menu';
    const x_pos = Math.floor(me.x / 1408),
      y_pos = Math.floor(me.y / 1408),
      owner = world.claims.get(x_pos + y_pos * 16);
    button(el, 'Resume', () => dialog.close());
    button(el, 'How to play', help);
    button(el, owner ? 'Release land · ' + owner : 'Claim this area', () => {
      send(owner ? 'QuadOwnRelease' : 'QuadOwnClaim', { x_pos, y_pos });
      dialog.close();
    });
    button(el, 'Leave world', leave);
  }
  function receive(k, d) {
    world.update(k, d);
    switch (k) {
      case 'PlayerPosInitial':
        if (!home) Object.assign(me, d);
        home = d;
        break;
      case 'ServerTime':
        minute = d.time_mins;
        break;
      case 'PlayerDied':
        if (d.id === id) die();
        break;
      case 'PlayerPVPDamage':
        hurt(d.damage, d.dir, d.id_damager);
        break;
      case 'PlayerPushed':
        vx = d.pushed_x;
        break;
      case 'CollectableCollected':
        if (d.player_id === id) sound('collectable_collected');
        break;
      case 'OwnedQuadNetwork':
        if (frame)
          hint(d.owner_name ? 'Claimed by ' + d.owner_name : 'Land released');
        break;
      case 'Bag':
        money = d.money;
        bag = d.nums
          .map((n, i) => ({ n: n + 32768, count: d.counts[i] }))
          .filter((s) => s.n);
        me.tool = d.gear[27] + 32768 || 24;
        hotbar();
        if (
          dialog.open &&
          ['Bag', 'Craft', 'Store', 'Sell', 'Buy'].includes(panel)
        )
          inventory(panel);
        break;
      case 'NetText2':
      case 'NetTextPM':
        say(
          (d.id === id
            ? ''
            : (world.actors.get('Player' + d.id)?.name || 'Player') + ': ') +
            d.text,
        );
        break;
      case 'ChestSendItems':
        if (health) {
          chest = d;
          inventory(panel === 'Store' ? 'Store' : 'Take');
        }
        break;
      default:
        if (chest && k.startsWith('Chest') && chest.chest_id === d.chest_id)
          send('ChestRequestItems', { chest_id: d.chest_id });
    }
  }
  function action(p, t) {
    if (!health || t < nextAction) return;
    nextAction = t + 285;
    const x = tile(wrap(p.x)) * 32,
      y = tile(p.y) * 32,
      n = me.tool,
      tool = items[n][3];
    if (y < 0 || y >= 22528) return;
    if (distance(p, me) > 475) return hint('Move closer');
    me.dir = delta(p.x, me.x + 24) < 0 ? -1 : 1;
    me.swing = t + 165;
    for (const a of world.actors.values()) {
      const dx = delta(p.x, a.x);
      if (dx < -10 || dx > a.w + 10 || p.y < a.y - 8 || p.y > a.y + a.h + 10)
        continue;
      if (a.group === 'NPC' && tool === 1) return inventory('Buy');
      if (a.target == null && (a.group !== 'Player' || tool !== 4)) continue;
      if (distance(a, me) > 235) return hint('Move closer');
      const damage =
        tool === 4 ? 20 + Math.min(6, Math.floor((n - 27) / 4)) * 5 : 5;
      if (a.target != null)
        send('MobDamage', { type: a.target, id: a.id, damage, dir: me.dir });
      else send('PlayerPVPDamage', { id: a.id, damage, dir: me.dir });
      sound('damage_tar');
      return;
    }
    if (tool === 4) return;
    for (const f of world.fixtures.values())
      if (
        delta(p.x, f.x) >= 0 &&
        delta(p.x, f.x) < (f.type === -32748 ? 32 : 64) &&
        p.y >= f.y &&
        p.y < f.y + (f.type === -32748 ? 96 : 64)
      ) {
        held = false;
        const v = f.type + 32768;
        if (tool === 3) send('WorldItemRemove', { id: f.id });
        else if (v === 60) send('ChestRequestItems', { chest_id: f.id });
        else if (v === 20)
          send('DoorInteract', { id: f.id, dir: me.dir === 1 });
        else if ([59, 100, 101, 102, 103].includes(v))
          send('SpawnSet', { bed_id: f.id });
        else inventory('Craft');
        return;
      }
    if (tool === 2)
      for (const tree of world.trees.values())
        if (
          Math.abs(delta(p.x, tree.x_tile * 32 + 16)) < 42 &&
          p.y >= tree.y_tile * 32 &&
          p.y < (tree.y_tile + tree.height_tiles + 2) * 32
        ) {
          send('TreeRemove', { x_tile: tree.x_tile, y_tile: tree.y_tile });
          sound('chopping');
          return;
        }
    if (tool === 2) return hint('Use the axe on a tree');
    const front = tool !== 3,
      old = world.get(x, y, front);
    let type = air;
    if (tool === 1 || tool === 3) {
      if (old === air) return;
      if (old === -126 && front) type = -127;
    } else if (old !== air) return hint('Choose an empty tile');
    else if (fixtures.includes(n)) {
      send('ItemPlaceInWorld', { x, y, type: n - 32768, dir: me.dir === 1 });
      held = false;
      return;
    } else if (seeds.includes(n)) {
      send('TreeAdd', {
        x_tile: x / 32,
        y_tile: y / 32,
        type: seeds.indexOf(n),
      });
      return;
    } else {
      type = materials.indexOf(n) - 128;
      if (type < air) return hint('Select a tool or block');
      if (
        delta(me.x, x) > -48 &&
        delta(me.x, x) < 32 &&
        me.y < y + 32 &&
        me.y + 86.4 > y
      )
        return;
    }
    // Native clients also predict edits; denial packets restore both layers.
    send(front ? 'TileSetTypeFG' : 'TileSetTypeBG', { x, y, type });
    world.put(x, y, type, front);
    sound(old === air ? 'placing_dirt' : 'mining_stone');
  }
  function physics(t) {
    if (!health) return;
    const dir =
      Number(keys.has('KeyD') || keys.has('ArrowRight')) -
      Number(keys.has('KeyA') || keys.has('ArrowLeft'));
    const water = world.get(me.x + 24, me.y + 32) === -100;
    if (dir) {
      me.dir = dir;
      me.walk = t + 50;
    }
    vx = vx * 0.6 + dir * 1.6;
    if (
      (keys.has('Space') || keys.has('ArrowUp') || keys.has('KeyW')) &&
      (water || world.blocked(me.x, me.y - 1))
    ) {
      vy = water ? 4 : 9;
      if (!water) sound('jump_player');
    }
    vy = Math.max(water ? -3 : -10, vy - (water ? 0.25 : 0.55));
    // Sweep in pixel increments so we land flush on tile boundaries.
    for (const axis of ['y', 'x']) {
      let amount = axis === 'y' ? vy : vx;
      while (Math.abs(amount) > 0.001) {
        const step = Math.sign(amount) * Math.min(1, Math.abs(amount));
        const x = wrap(me.x + (axis === 'x' ? step : 0)),
          y = me.y + (axis === 'y' ? step : 0);
        if (world.blocked(x, y)) {
          if (axis === 'y') {
            if (vy < 0) me.y = Math.floor(me.y);
            vy = 0;
          } else vx = 0;
          break;
        }
        me.x = x;
        me.y = y;
        amount -= step;
      }
    }
    for (const d of world.drops.values()) {
      d.vy -= 0.55;
      if (!world.solid(d.x, d.y + d.vy)) d.y += d.vy;
      else d.vy = 0;
      if (!world.solid(d.x + d.vx, d.y)) d.x += d.vx;
      d.vx *= 0.86;
    }
    if (world.get(me.x + 24, me.y + 3) === -99) hurt(25, 1);
    for (const a of world.actors.values())
      if (
        a.monster &&
        (a.state === 8 || a.type === -32767) &&
        delta(a.x, me.x) < 48 + a.w * 0.1 &&
        delta(me.x, a.x) < a.w * 1.1 &&
        a.y < me.y + 86 &&
        me.y < a.y + a.h * 1.5
      )
        hurt(20, delta(a.x, me.x) > 0 ? -1 : 1);
  }
  function loop(t) {
    elapsed += Math.min(120, t - last);
    last = t;
    while (elapsed >= 20) {
      physics(t);
      elapsed -= 20;
    }
    if (health && t - lastSync >= 50) {
      lastSync = t;
      send('PlayerUpdateUDP', { x: me.x, y: me.y, dir: me.dir });
    }
    const target = pointer && view.point(pointer);
    if (held && target) action(target, t);
    view.draw(t, minute, target);
    frame = requestAnimationFrame(loop);
  }
  function closeChat() {
    chat.hidden = true;
    chat.querySelector('input').blur();
  }
  function toggleChat() {
    if (!chat.hidden) return closeChat();
    reset();
    chat.hidden = false;
    chat.querySelector('input').focus();
  }
  function start() {
    view.resize();
    last = performance.now();
    immune = last + 3500;
    stats();
    frame = requestAnimationFrame(loop);
    on(window, 'resize', view.resize);
    on(window, 'blur', reset);
    on(dialog, 'cancel', (e) => {
      if (!health) e.preventDefault();
    });
    on(dialog, 'close', () => {
      if (chest) send('ChestDoneUsing', { chest_id: chest.chest_id });
      chest = panel = null;
    });
    on($('#pause'), 'click', menu);
    on($('#bag'), 'click', () => inventory());
    on($('#talk'), 'click', toggleChat);
    on(chat, 'submit', (e) => {
      e.preventDefault();
      const input = chat.querySelector('input'),
        text = input.value.trim();
      if (text) {
        say(name + ': ' + text);
        send('NetText2', { text });
      }
      input.value = '';
      closeChat();
    });
    on(window, 'keydown', (e) => {
      if (dialog.open) {
        if (e.code === 'KeyE' && panel !== 'death') dialog.close();
        return;
      }
      if (!chat.hidden) {
        if (e.key === 'Escape') closeChat();
        return;
      }
      if (e.repeat) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        toggleChat();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        menu();
      } else if (e.code === 'KeyE') inventory();
      else if (+e.key > 0) select(slots[+e.key - 1]);
      else {
        if (e.code === 'Space') e.preventDefault();
        keys.add(e.code);
      }
    });
    on(window, 'keyup', (e) => keys.delete(e.code));
    for (const b of document.querySelectorAll('#touch button')) {
      on(b, 'pointerdown', (e) => {
        b.setPointerCapture(e.pointerId);
        keys.add(b.dataset.key);
      });
      on(b, 'lostpointercapture', () => keys.delete(b.dataset.key));
    }
    on(canvas, 'pointerdown', (e) => {
      closeChat();
      canvas.setPointerCapture(e.pointerId);
      pointer = e;
      held = true;
      action(view.point(e), performance.now());
    });
    on(canvas, 'pointermove', (e) => (pointer = e));
    on(canvas, 'lostpointercapture', (e) => {
      held = false;
      if (e.pointerType !== 'mouse') pointer = null;
    });
    on(canvas, 'pointerleave', () => {
      if (!held) pointer = null;
    });
    on(canvas, 'contextmenu', (e) => e.preventDefault());
  }
  function stop() {
    listeners.abort();
    cancelAnimationFrame(frame);
    reset();
    clearTimeout(hintTimer);
    $('#hint').textContent = '';
    $('#close').hidden = false;
    $('#messages').replaceChildren();
    closeChat();
  }
  return { receive, start, stop };
}
