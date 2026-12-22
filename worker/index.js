import { DurableObject } from 'cloudflare:workers';
import { admin } from './admin.js';
import { CAPACITY, World } from './world.js';

function encodePassword(value) {
  return btoa(
    Array.from(new TextEncoder().encode(value), (b) =>
      String.fromCharCode(b),
    ).join(''),
  )
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/admin' || url.pathname === '/admin/restart')
      return admin(request, env, url);
    // Browser navigation opens the game. Keep the existing JSON discovery
    // response for clients and monitors requesting / without HTML.
    if (
      request.method === 'GET' &&
      url.pathname === '/' &&
      request.headers.get('Accept')?.includes('text/html')
    )
      return env.ASSETS.fetch(request);
    if (request.method !== 'GET')
      return new Response('GET only', { status: 405 });
    if (url.pathname.startsWith('/client/')) return env.ASSETS.fetch(request);
    if (!['/', '/health', '/play'].includes(url.pathname))
      return new Response('Not found', { status: 404 });
    if (url.pathname === '/play') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return env.ASSETS.fetch(new URL('/', url));
      }
      // Browser sockets cannot set custom headers. Negotiate the protocol
      // and accept the optional password only on the encrypted upgrade,
      // never in the request URL, storage, or selected subprotocol.
      const [protocol, credential] = (
        request.headers.get('Sec-WebSocket-Protocol') || ''
      ).split(/,\s*/);
      if (protocol === 'cloud-4') {
        if (
          env.WORLD_PASSWORD &&
          credential !== 'pw.' + encodePassword(env.WORLD_PASSWORD)
        )
          return new Response('Wrong password', { status: 403 });
        const headers = new Headers(request.headers);
        headers.set('Sec-WebSocket-Protocol', 'cloud-4');
        headers.set('X-Hinterlands-Protocol', '4');
        request = new Request(request, { headers });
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
  restart(legacy) {
    const old = this.world;
    const players = old.online;
    // No await between checkpoint and swap. If saving or loading fails,
    // leave the existing sessions running rather than kicking players.
    const fresh = this.ctx.storage.transactionSync(() => {
      for (const p of players) old.save(p);
      old.saveClock();
      return new World(this.sql, legacy);
    });
    clearInterval(this.timer);
    this.timer = null;
    this.world = fresh;
    for (const session of old.sessions)
      session.end(4010, 'World restarted. Rejoin.');
    return Response.json(
      { world: legacy ? 'legacy' : 'classic', disconnected: players.length },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }
  fetch(request) {
    const url = new URL(request.url);
    const legacy = url.searchParams.get('world') === 'legacy';
    if (url.pathname !== '/play' && url.pathname !== '/admin/restart')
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
    if (url.pathname === '/admin/restart' && request.method === 'POST')
      return this.restart(legacy);
    if (request.headers.get('X-Hinterlands-Protocol') !== '4')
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
      // Restart already checkpointed the old world. Late socket events must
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
      headers:
        request.headers.get('Sec-WebSocket-Protocol') === 'cloud-4'
          ? { 'Sec-WebSocket-Protocol': 'cloud-4' }
          : {},
    });
  }
}
