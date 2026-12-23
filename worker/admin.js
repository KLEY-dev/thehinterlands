import { timingSafeEqual } from 'node:crypto';

// Never render tokens or pass them to the Durable Object, URL or browser storage.
export function admin(request, env, url) {
  const enabled = (token) =>
    typeof token === 'string' &&
    /^[\x21-\x7e]{32,256}$/.test(token) &&
    token !== env.WORLD_PASSWORD;
  const restart = enabled(env.RESTART_TOKEN);
  const wipe = enabled(env.WIPE_TOKEN) && env.WIPE_TOKEN !== env.RESTART_TOKEN;
  if (
    url.pathname === '/admin' &&
    request.method === 'GET' &&
    (restart || wipe)
  )
    return page(restart, wipe);
  const wiping = url.pathname === '/admin/wipe';
  if (!(wiping ? wipe : restart))
    return new Response('Control disabled', { status: 404 });
  if (
    (!wiping && url.pathname !== '/admin/restart') ||
    request.method !== 'POST'
  )
    return new Response('Method not allowed', { status: 405 });

  const token = wiping ? env.WIPE_TOKEN : env.RESTART_TOKEN;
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
    (wiping
      ? request.headers.get('X-Confirm-Wipe') !== `WIPE ${world}`
      : request.headers.get('X-Confirm-Restart') !== world)
  )
    return new Response('Confirm one world', { status: 400 });
  const name = world === 'legacy' ? 'main' : 'classic-0449';
  return env.WORLDS.get(env.WORLDS.idFromName(name)).fetch(
    `${url.origin}${url.pathname}?world=${world}`,
    { method: 'POST' },
  );
}

function page(restart, wipe) {
  const nonce = crypto.randomUUID();
  return new Response(
    `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>HinterLands · World controls</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{background:#142324;color:#edf5ee;font:16px/1.5 system-ui;margin:0}
main{max-width:34rem;margin:5vh auto;padding:1.5rem}small{color:#a1d4c3;letter-spacing:.14em;font-weight:bold}
h1{margin:.25em 0;font-size:2rem}p{color:#c4d3cf}label,button,output{display:block;margin-top:1.25rem}
select,input:not([type=checkbox]),button{font:inherit;border:1px solid #617975;border-radius:.5rem;padding:.7rem;width:100%;margin-top:.35rem;background:#203334;color:inherit}
button{background:#ffcb8b;color:#271b0d;cursor:pointer;font-weight:bold;margin-top:1.5rem}button:disabled{opacity:.6}output{color:#ffdfb9}
details{margin-top:2rem;border:1px solid #ac5b56;padding:1rem;border-radius:.5rem}summary{color:#ffa99e;font-weight:bold;cursor:pointer}#wipe button{background:#ff998e}code{color:#fff;font-size:1rem}
</style>
<main><small>HINTERLANDS / HOST</small><h1>World controls</h1>
<label>World<select id="world"><option value="classic">Classic · cloud</option><option value="legacy">Legacy · cloud-old</option></select></label>
${
  restart
    ? `<form id="restart" method="post" autocomplete="off">
<h2>Restart world</h2><p>Players can rejoin immediately. Saves, builds and inventories stay. Loose drops, wild mobs and pending requests disappear.</p>
<label>Restart token<input type="password" required minlength="32" maxlength="256" autocomplete="off"></label>
<label><input type="checkbox" required> I understand this disconnects everyone in this world.</label>
<button>Restart selected world</button></form>`
    : ''
}
<details><summary>Wipe world · permanent</summary>
${
  wipe
    ? `<form id="wipe" method="post" autocomplete="off">
<p>This disconnects all players and restores the original map. It permanently deletes every build, chest, claim, team, saved position, inventory and gold balance in the selected world. There is no undo.</p>
<label>Wipe token<input type="password" required minlength="32" maxlength="256" autocomplete="off"></label>
<label>Type <code id="phrase"></code> to confirm<input id="typed" type="text" required autocomplete="off" spellcheck="false"></label>
<button>Wipe selected world</button></form>`
    : `<p>Disabled. Configure a separate WIPE_TOKEN secret in Cloudflare to enable wipes.</p>`
}
</details><output role="status"></output></main>
<script nonce="${nonce}">
const result = document.querySelector('output'), world = document.querySelector('#world');
const phrase = document.querySelector('#phrase'), typed = document.querySelector('#typed');
function resetForms() {
  for (const form of document.forms) form.reset();
  if (phrase) phrase.textContent = 'WIPE ' + world.value;
}
world.onchange = () => { resetForms(); result.textContent = ''; };
resetForms();
for (const form of document.forms) form.onsubmit = async event => {
  event.preventDefault();
  if (world.disabled) return;
  const selected = world.value, wiping = form.id === 'wipe';
  const action = wiping ? 'Wipe' : 'Restart';
  if (wiping && typed.value !== phrase.textContent) {
    result.textContent = 'Type the exact confirmation: ' + phrase.textContent;
    return;
  }
  if (!window.confirm(wiping ? 'Permanently erase all progress in ' + selected + '? This cannot be undone.' : 'Restart ' + selected + ' now?')) return;
  const headers = {Authorization: 'Bearer ' + form.querySelector('input[type=password]').value};
  headers['X-Confirm-' + action] = wiping ? typed.value : selected;
  resetForms();
  for (const control of document.querySelectorAll('button, select, input')) control.disabled = true;
  result.textContent = 'Requesting ' + form.id + '…';
  try {
    const response = await fetch('/admin/' + form.id + '?world=' + selected, {
      method:'POST', redirect:'error', credentials:'omit', headers
    });
    if (response.status === 403) { result.textContent = 'Invalid ' + form.id + ' token.'; return; }
    if (!response.ok) throw Error();
    const info = await response.json();
    result.textContent = (wiping ? 'Wiped ' : 'Restarted ') + info.world + '. Players disconnected: ' + info.disconnected + '.';
  } catch { result.textContent = action + ' not confirmed. Check the world before retrying.'; }
  finally { for (const control of document.querySelectorAll('button, select, input')) control.disabled = false; }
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
