import { DurableObject } from 'cloudflare:workers';
import { World } from './world.js';

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET')
      return new Response('GET only', { status: 405 });
    if (!['/', '/health', '/play'].includes(url.pathname))
      return new Response('Not found', { status: 404 });
    if (url.pathname === '/play') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
        return new Response('WebSocket required', { status: 426 });
      if (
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
  fetch(request) {
    const url = new URL(request.url);
    const legacy = url.searchParams.get('world') === 'legacy';
    this.world ??= new World(this.sql, legacy);
    if (url.pathname !== '/play')
      return Response.json(
        {
          game: 'The HinterLands',
          protocol: 'cloud-4',
          inventory: 'world-account-character',
          deathDrops: true,
          world: legacy ? 'legacy' : 'classic',
          online: this.world.online.length,
          capacity: 8,
          endpoint: `wss://${url.host}/play${legacy ? '?world=legacy' : ''}`,
          passwordRequired: !!this.env.WORLD_PASSWORD,
        },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    if (request.headers.get('X-Hinterlands-Protocol') !== '4')
      return new Response('Update Hinterlands.apk for world inventories', {
        status: 426,
      });
    if (this.world.sessions.size >= 8)
      return new Response('World full', { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const session = this.world.connect(server);

    const timeout = setTimeout(() => {
      if (!session.profile) end(4001, 'Login timeout');
    }, 60000);
    const end = (code, reason) => {
      clearTimeout(timeout);
      this.world.leave(session);
      if (!this.world.online.length) {
        clearInterval(this.timer);
        this.timer = null;
      }
      try {
        server.close(code, reason);
      } catch {
        /* peer already closed */
      }
    };
    server.addEventListener('message', (event) => {
      try {
        this.world.receive(session, event.data);
        if (session.profile) {
          clearTimeout(timeout);
          this.timer ??= setInterval(() => this.world.tick(), 100);
        }
      } catch (error) {
        console.warn('World message rejected', error.name);
        end(4002, 'Invalid login or packet');
      }
    });
    server.addEventListener('close', () => end(1000, 'Disconnected'));
    server.addEventListener('error', () => end(4003, 'Connection error'));
    return new Response(null, { status: 101, webSocket: client });
  }
}
