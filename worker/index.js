import { Buffer } from 'node:buffer';
import { DurableObject } from 'cloudflare:workers';
import { admin } from './admin.js';
import { CAPACITY, World } from './world.js';

const browserProtocol = 'hinterlands.cloud4';
function browserUpgrade(request) {
  return (
    request.headers.get('Sec-WebSocket-Protocol')?.split(',')[0].trim() ===
    browserProtocol
  );
}

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (['/admin', '/admin/restart', '/admin/wipe'].includes(url.pathname))
      return admin(request, env, url);
    if (request.method !== 'GET')
      return new Response('GET only', { status: 405 });
    // Browser runtime and Android fallback are static assets. WSS upgrades
    // still use the original password check and Durable Object below.
    if (
      url.pathname.startsWith('/android/') ||
      url.pathname.startsWith('/native/') ||
      (url.pathname === '/' &&
        request.headers.get('Accept')?.includes('text/html'))
    )
      return env.ASSETS.fetch(request);
    if (!['/', '/health', '/play'].includes(url.pathname))
      return new Response('Not found', { status: 404 });
    if (url.pathname === '/play') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
        return env.ASSETS.fetch(new URL('/', url));
      // Browser WebSocket constructors cannot set Android's custom headers.
      // Select only the public protocol, never echo a password or put it in a URL.
      if (browserUpgrade(request)) {
        if (request.headers.get('Origin') !== url.origin)
          return new Response('Wrong origin', { status: 403 });
        const offered = request.headers
          .get('Sec-WebSocket-Protocol')
          .split(',');
        if (
          env.WORLD_PASSWORD &&
          offered[1]?.trim() !==
            'password.' + Buffer.from(env.WORLD_PASSWORD).toString('base64url')
        )
          return new Response('Wrong password', { status: 403 });
      } else if (
        env.WORLD_PASSWORD &&
        request.headers.get('X-World-Password') !== env.WORLD_PASSWORD
      )
        return new Response('Wrong password', { status: 403 });
    }
    // Never overlay the new ocean on the old world's buildings. Limit the
    // selector to exactly two private storage namespaces.
    const name =
      url.searchParams.get('world') === 'legacy' ? 'main' : 'classic-0449';
    return env.WORLDS.get(env.WORLDS.idFromName(name)).fetch(request);
  },
};

// One SQLite-backed instance serializes all changes to this world. The standard
// WebSocket API keeps the in-memory streaming session alive while in use.
export class HinterlandsWorld extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
  }
  reset(legacy, wipe) {
    const old = this.world;
    const players = old.online;
    // Atomically replace just this world's data. If recreation fails, SQLite
    // rolls back and the old world, timer and sockets remain in service.
    const fresh = this.ctx.storage.transactionSync(() => {
      if (wipe) {
        // World recreates the schema and loads the original map snapshot.
        // Drop fixtures as well as its rows to reset its ID sequence.
        for (const table of [
          'beds',
          'fixtures',
          'claims',
          'bags',
          'players',
          'tiles',
          'vegetation',
          'grass',
          'clock',
        ]) {
          this.sql.exec(`DROP TABLE ${table}`);
        }
      } else {
        for (const p of players) old.save(p);
        old.saveClock();
      }
      return new World(this.sql, legacy);
    });
    clearInterval(this.timer);
    this.timer = null;
    this.world = fresh;
    for (const session of old.sessions)
      session.end(
        wipe ? 4011 : 4010,
        wipe ? 'World wiped. Rejoin.' : 'World restarted. Rejoin.',
      );
    return Response.json(
      {
        world: legacy ? 'legacy' : 'classic',
        disconnected: players.length,
        ...(wipe ? { wiped: true } : {}),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }
  fetch(request) {
    const url = new URL(request.url);
    const legacy = url.searchParams.get('world') === 'legacy';
    if (url.pathname === '/admin/restart' || url.pathname === '/admin/wipe') {
      if (request.method !== 'POST') return new Response(null, { status: 405 });
      this.world ??= new World(this.sql, legacy);
      return this.reset(legacy, url.pathname === '/admin/wipe');
    }
    if (url.pathname !== '/play')
      return Response.json(
        {
          game: 'The HinterLands',
          protocol: 'cloud-4',
          inventory: 'world-account-character',
          deathDrops: true,
          world: legacy ? 'legacy' : 'classic',
          online: this.world?.online.length ?? 0,
          capacity: CAPACITY,
          endpoint: `wss://${url.host}/play${legacy ? '?world=legacy' : ''}`,
          passwordRequired: !!this.env.WORLD_PASSWORD,
        },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    this.world ??= new World(this.sql, legacy);
    const browser = browserUpgrade(request);
    if (!browser && request.headers.get('X-Hinterlands-Protocol') !== '4')
      return new Response('Update Hinterlands.apk for world inventories', {
        status: 426,
      });
    if (this.world.sessions.size >= CAPACITY)
      return new Response('World full', { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const world = this.world;
    const session = world.connect(server);

    const timeout = setTimeout(() => {
      if (!session.profile) end(4001, 'Login timeout');
    }, 60000);
    const end = (code, reason) => {
      if (!world.sessions.has(session)) return;
      clearTimeout(timeout);
      // The old world was already checkpointed or erased. Late socket events must
      // not save stale coordinates or stop the replacement simulation.
      if (world === this.world) world.leave(session);
      else world.sessions.delete(session);
      if (world === this.world && !world.online.length) {
        clearInterval(this.timer);
        this.timer = null;
      }
      try {
        server.close(code, reason);
      } catch {
        /* peer already closed */
      }
    };
    session.end = end;
    server.addEventListener('message', (event) => {
      if (!world.sessions.has(session)) return;
      try {
        world.receive(session, event.data);
        if (session.profile) {
          clearTimeout(timeout);
          this.timer ??= setInterval(() => world.tick(), 50);
        }
      } catch (error) {
        console.warn('World message rejected', error.name);
        end(4002, 'Invalid login or packet');
      }
    });
    server.addEventListener('close', () => end(1000, 'Disconnected'));
    server.addEventListener('error', () => end(4003, 'Connection error'));
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: browser ? { 'Sec-WebSocket-Protocol': browserProtocol } : {},
    });
  }
}
