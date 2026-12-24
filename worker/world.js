import { frame, sendFrame } from './wire.js';
export { frame } from './wire.js';
import { Inventory, loadSwordStock } from './inventory.js';
import { item } from './objects.js';
import { cleanShots, killSelf } from './combat.js';
import { action } from './actions.js';
import { Plants } from './plants.js';
import { ObjectsInWorld } from './objects.js';
import { Life } from './life.js';
import { randomBytes } from 'node:crypto';
import { authenticate, character } from './login.js';
import {
  Terrain,
  AIR,
  LEAF,
  TILE,
  PIXELS,
  chunkId,
  wrap,
  distance,
  GRASS,
  DIRT,
  drop,
} from './terrain.js';

export const CAPACITY = 12;
const grid = 16;
const inRange = (n, max) => Number.isInteger(n) && n >= 0 && n < max;
const validPoint = ({ x, y }) =>
  Number.isFinite(x) &&
  Number.isFinite(y) &&
  x >= 0 &&
  y >= 0 &&
  x < PIXELS &&
  y < PIXELS;
const byte = (n) => (Number.isInteger(n) && n >= -128 && n <= 127 ? n : 0);
const norm = (name) => name.trim().toLowerCase();

function send(p, kind, data) {
  p.socket.send(frame(kind, data));
}
function notice(p, text) {
  send(p, 'NetText2', { id: p.id, text: '[World] ' + text });
}

export class World {
  constructor(sql, legacy = false, transactionSync = (fn) => fn()) {
    this.transactionSync = transactionSync;
    this.sql = sql;
    this.sessions = new Set();
    sql.exec(
      'CREATE TABLE IF NOT EXISTS bags(identity TEXT,name TEXT,body TEXT NOT NULL,PRIMARY KEY(identity,name))',
    );
    // World_2015_07_26 starts at noon and advances one game minute per
    // active second. Store the in-game time, not wall time between sessions.
    sql.exec(
      'CREATE TABLE IF NOT EXISTS clock(id INTEGER PRIMARY KEY, minutes INTEGER)',
    );
    const [savedClock] = sql.exec('SELECT minutes FROM clock WHERE id=1');
    this.minutes = savedClock?.minutes ?? 720;
    this.started = null;
    sql.exec(
      'CREATE TABLE IF NOT EXISTS beds(identity TEXT PRIMARY KEY,bed INTEGER)',
    );
    this.terrain = new Terrain(sql, legacy);
    this.spawn = this.terrain.spawn;
    this.objects = new ObjectsInWorld(this);
    this.soldSwords = loadSwordStock(sql);
    this.life = new Life(this);
    this.plants = new Plants(this);
    sql.exec(
      'CREATE TABLE IF NOT EXISTS claims (x INTEGER,y INTEGER,owner TEXT UNIQUE,name TEXT,editors TEXT,PRIMARY KEY(x,y))',
    );
    sql.exec(
      'CREATE TABLE IF NOT EXISTS players (identity TEXT PRIMARY KEY,team INTEGER NOT NULL DEFAULT 0,leader INTEGER UNIQUE,x REAL,y REAL)',
    );
  }
  clock() {
    const elapsed =
      this.started === null
        ? 0
        : Math.floor((Date.now() - this.started) / 1000);
    return (this.minutes + elapsed) % 1440;
  }
  saveClock(minutes = this.clock()) {
    this.minutes = minutes;
    this.started = this.online.length ? Date.now() : null;
    this.sql.exec('INSERT OR REPLACE INTO clock VALUES(1,?)', minutes);
  }
  get online() {
    return [...this.sessions].filter((p) => p.profile);
  }
  broadcast(kind, data, exclude, chunk) {
    const message = frame(kind, data);
    for (const p of this.sessions)
      if (
        p.profile &&
        p !== exclude &&
        (chunk === undefined || p.loaded.has(chunk))
      )
        sendFrame(p, message);
  }
  tick(now = Date.now()) {
    this.life.tick(now);
    this.plants.grow(now);
    for (const p of this.online) {
      cleanShots(this, p, now);
      if (now - p.lastClock >= 5000) {
        send(p, 'ServerTime', { time_mins: this.clock() });
        p.lastClock = now;
      }
    }
  }
  canReach(p, x, y) {
    if (!Number.isSafeInteger(x)) return false;
    x = wrap(x);
    if (
      !Number.isInteger(y) ||
      !validPoint({ x, y }) ||
      distance({ x, y }, p.profile) > 512
    )
      return false;
    const tx = Math.floor(x / TILE),
      ty = Math.floor(y / TILE);
    return p.loaded.has(chunkId(tx, ty));
  }
  canUse(p, x, y) {
    if (!this.canReach(p, x, y)) return false;
    const tx = Math.floor(wrap(x) / TILE),
      ty = Math.floor(y / TILE);
    const claim = this.claimAt(Math.floor(tx / LEAF), Math.floor(ty / LEAF));
    return (
      !claim ||
      claim.owner === p.key ||
      JSON.parse(claim.editors).includes(p.key)
    );
  }
  connect(socket) {
    let id = 1;
    while ([...this.sessions].some((p) => p.id === id)) id++;
    if (id > CAPACITY) throw Error('World full');
    const now = Date.now();
    const p = {
      socket,
      send: (kind, data) => send(p, kind, data),
      notice: (text) => notice(p, text),
      id,
      loaded: new Set(),
      visible: new WeakSet(),
      shots: new Map(),
      hits: new Map(),
      deadline: now + 60000,
      window: now,
      count: 0,
      lastSave: now,
      lastClock: now,
    };
    this.sessions.add(p);
    send(p, 'Ready', id);
    return p;
  }
  spawnPoint(p) {
    if (p.bed == null) return this.spawn;
    const [bed] = this.sql.exec('SELECT x,y FROM fixtures WHERE id=?', p.bed);
    return bed ?? this.spawn;
  }
  move(p, { x, y, dir }, now) {
    p.lastMove = now;
    Object.assign(p.profile, { x, y });
    this.stream(p);
    p.motion = { id_player: p.id, x, y, dir: byte(dir) };
    this.broadcast('PlayerUpdateUDP', p.motion, p);
    if (now - p.lastSave > 30000) this.save(p);
  }
  save(p) {
    const point = p.respawn ?? p.profile;
    this.sql.exec(
      'UPDATE players SET x=?,y=? WHERE identity=?',
      point.x,
      point.y,
      p.key,
    );
    p.lastSave = Date.now();
  }
  leave(p) {
    if (!this.sessions.delete(p) || !p.profile) return;
    cleanShots(this, p, Infinity);
    for (const other of this.online) other.hits.delete(p.id);
    this.save(p);
    if (!this.online.length) {
      this.saveClock();
      this.life = new Life(this);
    }
    this.broadcast('PlayerDisconnect', { player_id: p.id });
  }
  receive(p, message) {
    if (!this.sessions.has(p)) return;
    if (typeof message !== 'string' || message.length > 8192)
      throw Error('Invalid frame');
    const now = Date.now();
    if (now - p.window >= 1000) {
      p.window = now;
      p.count = 0;
    }
    if (++p.count > 180) throw Error('Request limit');
    const split = message.indexOf('\n'),
      kind = message.slice(0, split),
      data = JSON.parse(message.slice(split + 1));
    if (split < 1 || !data || typeof data !== 'object' || Array.isArray(data))
      throw Error('Invalid message');
    if (!p.profile) {
      if (kind !== 'Login') return;
      if (!data.profile && !p.nonce) {
        p.nonce = randomBytes(32);
        return send(p, 'Login', { nonce: Array.from(new Int8Array(p.nonce)) });
      }
      return this.login(p, data);
    }
    // 0.449 predicts most edits. Reply even on denial to undo the prediction.
    const predicted = [
      'BagAction',
      'ItemHeldChanged',
      'TileSetTypeFG',
      'TileSetTypeBG',
      'TreeAdd',
      'CollectableSpawn',
      'ItemPlaceInWorld',
      'ChestRemoveAll',
      'ChestRemoveItem',
      'ChestAddItem',
      'ChestRemoveItemCount',
      'ProjectileSpawn',
    ].includes(kind);
    const before = p.bag.state;
    if (
      !p.dead ||
      ['PlayerStats', 'PlayerUpdateUDP', 'NetText2', 'NetTextPM'].includes(kind)
    )
      this.dispatch(p, kind, data, now);
    if (predicted || p.bag.state !== before) p.bag.sync();
  }
  dispatch(p, kind, data, now) {
    // The game can report a position just beyond the seam or an already
    // wrapped position. Canonicalize before checking speed, claims or storage.
    if (Number.isFinite(data.x)) {
      if (data.x < -PIXELS || data.x > PIXELS * 2) return;
      data.x = wrap(data.x);
    }
    // v109+ applies the sword multiplier in PlayerNew, before hit rounding.
    // Older builds send unscaled melee hits. Leave utility actions and
    // projectiles (which may land after a weapon switch) alone.
    if (
      !p.balanced &&
      (kind === 'MobDamage' || kind === 'PlayerPVPDamage') &&
      Number.isInteger(data.damage) &&
      data.damage > 0 &&
      data.damage <= 32767
    ) {
      const held = p.bag.state.gear[27];
      if (
        held === p.bag.state.gear[10] &&
        [27, 31, 35, 39, 43, 47, 51].some((n) => item(n) === held) &&
        ![...p.shots.values()].some(
          (shot) =>
            !shot.used && shot.expires > now && shot.damage === data.damage,
        )
      )
        data.damage = Math.max(1, Math.floor(data.damage / 2));
    }
    switch (kind) {
      case 'BagAction':
        return p.bag.command(data);
      case 'PlayerUpdateUDP': {
        if (!validPoint(data)) return;
        // UpdateTimers may move the body before the respawn button is
        // pressed. While dead accept only the server's chosen spawn point.
        if (p.dead) {
          if (distance(data, p.respawn) < 160)
            this.move(p, { ...p.respawn, dir: data.dir }, now);
          return;
        }
        const dt = Math.min(4, (now - p.lastMove) / 1000);
        if (distance(data, p.profile) > 640 + dt * 2000) return;
        this.move(p, data, now);
        break;
      }
      case 'PlayerUpdateTCP':
        p.pose = {
          id_player: p.id,
          UI_open_type: byte(data.UI_open_type),
          blink_on: !!data.blink_on,
          chat_open: !!data.chat_open,
          curr_anim: byte(data.curr_anim),
          curr_anim_track2: byte(data.curr_anim_track2),
          shield_size: byte(data.shield_size ?? -128),
          shooting_angle: (data.shooting_angle << 16) >> 16,
        };
        this.broadcast(kind, p.pose, p);
        break;
      case 'TreeAdd':
      case 'TreeHarvest':
      case 'TreeRemove':
        return this.plants.receive(p, kind, data);
      case 'BugRemove':
      case 'CollectableSpawn':
      case 'MobDamage':
        return this.life.receive(p, kind, data);
      case 'ItemPlaceInWorld':
      case 'WorldItemRemove':
      case 'DoorInteract':
      case 'SignText':
      case 'ChestRequestItems':
      case 'ChestDoneUsing':
      case 'ChestRemoveAll':
      case 'ChestAddItem':
      case 'ChestRemoveItem':
      case 'ChestMoveItem':
      case 'ChestRemoveItemCount':
        return this.objects.receive(p, kind, data);
      case 'NetText2':
        return this.chat(p, data.text);
      case 'PlayerTeamChange':
        return this.team(p, data.new_team);
      case 'QuadOwnClaim':
      case 'QuadOwnRelease':
      case 'QuadOwnChangeAccess':
        return this.claim(p, kind, data);
      case 'TileSetTypeFG':
      case 'TileSetTypeBG':
      case 'TileFGToBG':
      case 'TileBGToFG':
        return this.edit(p, kind, data);
      default:
        return action(this, p, kind, data);
    }
  }
  login(p, data) {
    const key = authenticate(p, data);
    if (this.online.some((other) => other.key === key))
      throw Error('Already online');
    const [saved] = this.sql.exec(
      'SELECT * FROM players WHERE identity=?',
      key,
    );
    const pos =
      saved && validPoint(saved) ? { x: saved.x, y: saved.y } : this.spawn;
    const [home] = this.sql.exec('SELECT bed FROM beds WHERE identity=?', key);
    p.bed = home?.bed;
    const profile = character(data.profile, key, p.id, saved?.team ?? 0, pos);
    if (
      this.online.some(
        (other) => norm(other.profile.name) === norm(profile.name),
      )
    )
      throw Error('Name in use');
    this.sql.exec('INSERT OR IGNORE INTO players(identity) VALUES(?)', key);
    this.sql.exec(
      'UPDATE claims SET name=? WHERE owner=? AND name<>?',
      profile.name,
      key,
      profile.name,
    );
    Object.assign(p, {
      key,
      profile,
      lastMove: Date.now(),
      leader: saved?.leader,
    });
    p.bag = new Inventory(this, p, norm(profile.name));
    this.started ??= Date.now();
    send(p, 'PlayerPosInitial', pos);
    send(p, 'QuadTreeDef', { width: PIXELS, height: PIXELS, max_size: 2560 });
    this.stream(p);
    send(p, 'ServerTime', { time_mins: this.clock() });
    send(p, 'QuadOwnedDefNetwork', {
      quad_owned_width: grid,
      quad_owned_height: grid,
    });
    for (const claim of this.sql.exec('SELECT * FROM claims'))
      this.sendClaim(claim, p);
    // PlayerInitial contains gear, team and score, but not current HP,
    // facing or shield. Idle clients may not resend these until they change.
    for (const other of this.online) {
      if (other === p) continue;
      send(p, 'PlayerInitial', other.profile);
      send(p, 'ItemHeldChanged', other.bag.held());
      if (other.motion) send(p, 'PlayerUpdateUDP', other.motion);
      if (other.pose) send(p, 'PlayerUpdateTCP', other.pose);
      if (other.stats) send(p, 'PlayerStats', other.stats);
    }
    this.broadcast('PlayerInitial', profile, p);
    this.broadcast('ItemHeldChanged', p.bag.held(), p);
    send(p, 'PlayerTeamChange', { id: p.id, new_team: profile.team });
    this.life.join(p);
    p.bag.sync();
    send(p, 'Finished', { type: -128 });
    this.life.sendVillagers(p);
    // The first PlayerPosInitial teleports; subsequent ones only set the
    // death destination. A saved logout position is not a spawn point.
    const homePoint = this.spawnPoint(p);
    if (distance(homePoint, pos) > 0) send(p, 'PlayerPosInitial', homePoint);
    notice(
      p,
      `World inventory loaded for ${profile.name}. Death drops items except basic wooden tools. /helpworld`,
    );
  }
  stream(p) {
    const cx = Math.floor(p.profile.x / (LEAF * TILE)),
      cy = Math.floor(p.profile.y / (LEAF * TILE));
    if (p.cx === cx && p.cy === cy) return;
    p.cx = cx;
    p.cy = cy;
    for (let column = cx - 1; column <= cx + 1; column++)
      for (let y = cy - 1; y <= cy + 1; y++) {
        const x = wrap(column, grid);
        const id = x + grid * y;
        if (!inRange(y, grid) || p.loaded.has(id)) continue;
        // Reuse encoded terrain on subsequent logins; edits invalidate the
        // affected leaf only. Trees and fixtures are always streamed live.
        for (const packet of this.terrain.packets(id)) p.socket.send(packet);
        p.loaded.add(id);
        this.plants.stream(p, id);
        this.objects.stream(p, id);
      }
  }
  claimAt(x, y) {
    return [
      ...this.sql.exec('SELECT * FROM claims WHERE x=? AND y=?', x, y),
    ][0];
  }
  sendClaim({ x, y, owner, name, editors }, to) {
    const packet = {
      x_pos: x,
      y_pos: y,
      owner_info: owner ? 2 : 0,
      owner_name: name || '',
      owner_device_hashkey: owner || '',
      editors_device_hashkey: JSON.parse(editors || '[]'),
      minutes_till_free: 0,
    };
    if (to) send(to, 'OwnedQuadNetwork', packet);
    else this.broadcast('OwnedQuadNetwork', packet);
  }
  claim(
    p,
    kind,
    { x_pos: x, y_pos: y, device_hashkey_user: target, request_type: action },
  ) {
    if (!inRange(x, grid) || !inRange(y, grid)) return;
    const old = this.claimAt(x, y);
    if (kind === 'QuadOwnClaim') {
      if (
        old ||
        [...this.sql.exec('SELECT 1 FROM claims WHERE owner=?', p.key)].length
      )
        return notice(p, 'Already claimed or one-claim limit reached.');
      this.sql.exec(
        'INSERT INTO claims VALUES(?,?,?,?,?)',
        x,
        y,
        p.key,
        p.profile.name,
        '[]',
      );
    } else if (old?.owner !== p.key)
      return notice(p, 'Only the owner can change this claim.');
    else if (kind === 'QuadOwnRelease') {
      this.sql.exec('DELETE FROM claims WHERE x=? AND y=?', x, y);
      return this.sendClaim({ x, y });
    } else {
      const editors = new Set(JSON.parse(old.editors));
      if (
        action === 0 &&
        this.online.some((other) => other.key === target) &&
        editors.size < 32
      )
        editors.add(target);
      else if (action === 1) editors.delete(target);
      else return;
      this.sql.exec(
        'UPDATE claims SET editors=? WHERE x=? AND y=?',
        JSON.stringify([...editors]),
        x,
        y,
      );
    }
    this.sendClaim(this.claimAt(x, y));
  }
  edit(p, kind, data) {
    if (!validPoint(data)) return;
    const x = Math.floor(data.x / TILE),
      y = Math.floor(data.y / TILE),
      chunk = chunkId(x, y);
    if (!p.loaded.has(chunk)) return;

    const fg = kind === 'TileSetTypeFG' || kind === 'TileFGToBG',
      toggle = kind === 'TileFGToBG' || kind === 'TileBGToFG';
    const old = this.terrain.get(x, y, fg),
      other = this.terrain.get(x, y, !fg);
    const point = { x: x * TILE + 16, y: y * TILE + 16 };
    // InteractWithWorldUI sends DIRT for the first hit, then AIR for the
    // second. Never award a drop, or remove a rooted tree, on the first hit.
    const strip = fg && !toggle && old === GRASS && data.type === DIRT;
    const invalid = toggle
      ? old === AIR || other !== AIR
      : !inRange(data.type - AIR, 37) ||
        !Number.isInteger(data.type) ||
        (old !== AIR && data.type !== AIR && !strip) ||
        (fg && old === GRASS && data.type === AIR);
    // The tree base and the soil underneath can be in different claims.
    const protectedTree =
      fg &&
      (toggle || data.type === AIR) &&
      this.plants.at(x, y + 1) &&
      !this.canUse(p, point.x, point.y + TILE);
    const place = !toggle && old === AIR && data.type !== AIR;
    const bucket = (type) =>
      type === -100 ? item(111) : type === -99 ? item(112) : null;
    const filled = bucket(data.type);
    if (
      invalid ||
      protectedTree ||
      !this.canUse(p, point.x, point.y) ||
      (place &&
        (data.type === GRASS ||
          !p.bag.exchange(
            [[filled ?? drop(data.type), 1]],
            filled ? [[item(110), 1]] : [],
          ))) ||
      (!toggle &&
        bucket(old) &&
        !p.bag.exchange([[item(110), 1]], [[bucket(old), 1]]))
    ) {
      // The game applies local edits optimistically. Resync both layers on denial.
      for (const layer of [true, false]) {
        const type = this.terrain.get(x, y, layer),
          packet = layer ? 'TileSetTypeFG' : 'TileSetTypeBG';
        send(p, packet, { ...point, type: AIR });
        if (type !== AIR) send(p, packet, { ...point, type });
      }
      return;
    }
    if (toggle) {
      this.terrain.set(x, y, fg, AIR);
      this.terrain.set(x, y, !fg, old);
      this.broadcast(kind, point, p, chunk);
    } else if (old !== data.type) {
      this.terrain.set(x, y, fg, data.type);
      this.broadcast(kind, { ...point, type: data.type }, p, chunk);
      if (data.type === AIR && drop(old))
        this.life.mined(data.x, data.y, drop(old), fg);
    }
    if (fg || toggle) this.plants.changed(x, y);
  }
  join(p, color, owner = false) {
    if (owner) p.leader = color;
    p.pending = null;
    p.profile.team = color;
    this.sql.exec(
      'UPDATE players SET team=?,leader=? WHERE identity=?',
      color,
      p.leader ?? null,
      p.key,
    );
    this.broadcast('PlayerTeamChange', { id: p.id, new_team: color });
  }
  team(p, color) {
    if (!inRange(color, 7)) return;
    p.pending = null;
    send(p, 'PlayerTeamChange', { id: p.id, new_team: p.profile.team });
    if (p.profile.team === color) return;
    if (p.leader) return notice(p, 'Owners stay with their color.');
    if (color < 2) return this.join(p, color);
    const [leader] = this.sql.exec(
      'SELECT identity FROM players WHERE leader=?',
      color,
    );
    if (!leader) {
      this.join(p, color, true);
      return notice(p, 'You own this color.');
    }
    const owner = this.online.find((o) => o.key === leader.identity);
    if (!owner) return notice(p, 'Team owner offline.');
    p.pending = color;
    notice(
      owner,
      `Join request: /accept ${p.profile.name} or /deny ${p.profile.name}`,
    );
    notice(p, 'Waiting for team approval.');
  }
  chat(p, text) {
    if (typeof text !== 'string' || !text.trim() || text.length > 365) return;
    if (/^\/kill(?:\s|$)/i.test(text.trim())) {
      if (text.trim().toLowerCase() !== '/kill')
        return notice(p, 'Usage: /kill (your own character only).');
      return killSelf(this, p);
    }
    const command = /^\/(accept|deny)\s+(.+)$/i.exec(text);
    if (command) {
      const target = this.online.find(
        (o) => norm(o.profile.name) === norm(command[2]),
      );
      if (!p.leader || target?.pending !== p.leader)
        return notice(p, 'No matching request for your team.');
      const accept = command[1].toLowerCase() === 'accept';
      target.pending = null;
      if (accept) this.join(target, p.leader);
      for (const member of [p, target])
        notice(member, accept ? 'Request accepted.' : 'Request denied.');
    } else if (text === '/helpworld')
      notice(
        p,
        'Choose a color in Social. Owners: /accept Name or /deny Name. /online lists players. /kill kills your character and drops items.',
      );
    else if (text === '/online')
      notice(p, this.online.map((o) => o.profile.name).join(', '));
    else this.broadcast('NetText2', { id: p.id, text }, p);
  }
}
