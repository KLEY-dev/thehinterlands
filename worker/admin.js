import { timingSafeEqual } from 'node:crypto';

// Only accept a separate, high-entropy runtime secret. Never render it or
// pass credentials on to the Durable Object, a URL or a client-side store.
export function admin(request, env, url) {
  const token = env.RESTART_TOKEN;
  if (
    !/^[\x21-\x7e]{32,256}$/.test(token ?? '') ||
    token === env.WORLD_PASSWORD
  )
    return new Response('Restart control disabled', { status: 404 });
  if (url.pathname === '/admin' && request.method === 'GET') return page();
  if (url.pathname !== '/admin/restart' || request.method !== 'POST')
    return new Response('Method not allowed', { status: 405 });

  const provided = new TextEncoder().encode(
    request.headers.get('Authorization') ?? '',
  );
  const expected = new TextEncoder().encode('Bearer ' + token);
  if (
    provided.length !== expected.length ||
    !timingSafeEqual(provided, expected)
  )
    return new Response('Forbidden', { status: 403 });
  const world = url.searchParams.get('world');
  if (
    url.searchParams.getAll('world').length !== 1 ||
    !['classic', 'legacy'].includes(world) ||
    request.headers.get('X-Confirm-Restart') !== world
  )
    return new Response('Confirm one world', { status: 400 });
  const name = world === 'legacy' ? 'main' : 'classic-0449';
  return env.WORLDS.get(env.WORLDS.idFromName(name)).fetch(
    `${url.origin}/admin/restart?world=${world}`,
    { method: 'POST' },
  );
}

function page() {
  const nonce = crypto.randomUUID();
  return new Response(
    `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>HinterLands · World restart</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{background:#142324;color:#edf5ee;font:16px/1.5 system-ui;margin:0}
main{max-width:32rem;margin:7vh auto;padding:1.5rem}small{color:#a1d4c3;letter-spacing:.14em;font-weight:bold}
h1{margin:.25em 0;font-size:2rem}p{color:#c4d3cf}label,button,output{display:block;margin-top:1.25rem}
select,input[type=password],button{font:inherit;border:1px solid #617975;border-radius:.5rem;padding:.7rem;width:100%;margin-top:.35rem;background:#203334;color:inherit}
button{background:#ffcb8b;color:#271b0d;cursor:pointer;font-weight:bold;margin-top:1.5rem}button:disabled{opacity:.6}output{color:#ffdfb9}
</style>
<main><small>HINTERLANDS / HOST</small><h1>Restart world</h1>
<p>Players will disconnect and can rejoin immediately. Saves, builds and inventories stay. Loose drops, wild mobs and pending requests disappear.</p>
<form id="restart" method="post" autocomplete="off">
<label>World<select id="world"><option value="classic">Classic · cloud</option><option value="legacy">Legacy · cloud-old</option></select></label>
<label>Restart token<input type="password" id="token" required minlength="32" maxlength="256" autocomplete="off"></label>
<label><input type="checkbox" id="confirm" required> I understand this disconnects everyone in this world.</label>
<button>Restart selected world</button></form><output role="status"></output></main>
<script nonce="${nonce}">
const form = document.querySelector('form'), button = form.querySelector('button');
const result = document.querySelector('output'), world = document.querySelector('#world');
const check = document.querySelector('#confirm'), token = document.querySelector('#token');
world.onchange = () => { check.checked = false; result.textContent = ''; };
form.onsubmit = async event => {
  event.preventDefault();
  if (button.disabled || !check.checked) return;
  const selected = world.value;
  if (!window.confirm('Restart ' + selected + ' now?')) return;
  button.disabled = world.disabled = true;
  result.textContent = 'Requesting restart…';
  try {
    const response = await fetch('/admin/restart?world=' + selected, {
      method:'POST', redirect:'error', credentials:'omit',
      headers:{ Authorization:'Bearer ' + token.value, 'X-Confirm-Restart':selected }
    });
    if (response.status === 403) { result.textContent = 'Invalid restart token.'; return; }
    if (!response.ok) throw Error();
    const info = await response.json();
    result.textContent = 'Restarted ' + info.world + '. Players disconnected: ' + info.disconnected + '.';
  } catch { result.textContent = 'Restart not confirmed. Check the world before retrying.'; }
  finally { button.disabled = world.disabled = check.checked = false; token.value = ''; }
};
</script></html>`,
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': `default-src 'none'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'`,
      },
    },
  );
}
