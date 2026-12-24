import { timingSafeEqual } from 'node:crypto';

// Never render tokens or pass them to the Durable Object, URL or browser storage.
export function admin(request, env, url, cloudWorld) {
  const enabled = (token) =>
    typeof token === 'string' &&
    /^[\x21-\x7e]{32,256}$/.test(token) &&
    token !== env.WORLD_PASSWORD;
  const restart = enabled(env.RESTART_TOKEN);
  const wipeIssue = !env.WIPE_TOKEN
    ? 'The running Worker has no WIPE_TOKEN.'
    : !enabled(env.WIPE_TOKEN)
      ? 'WIPE_TOKEN must be 32–256 printable ASCII characters without spaces and different from the world password.'
      : env.WIPE_TOKEN === env.RESTART_TOKEN
        ? 'WIPE_TOKEN matches RESTART_TOKEN. Generate a different value for WIPE_TOKEN.'
        : '';
  if (
    url.pathname === '/admin' &&
    request.method === 'GET' &&
    (restart || env.WIPE_TOKEN)
  )
    return page(restart, wipeIssue);
  const wiping = url.pathname === '/admin/wipe';
  if (wiping ? wipeIssue : !restart)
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
    world !== 'classic' ||
    (wiping
      ? request.headers.get('X-Confirm-Wipe') !== 'WIPE cloud'
      : request.headers.get('X-Confirm-Restart') !== world)
  )
    return new Response('Confirm one world', { status: 400 });
  return cloudWorld(env).fetch(`${url.origin}${url.pathname}?world=${world}`, {
    method: 'POST',
  });
}

function page(restart, wipeIssue) {
  const nonce = crypto.randomUUID();
  return new Response(
    `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>HinterLands · HinterLands Cloud</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{background:#142324;color:#edf5ee;font:16px/1.5 system-ui;margin:0}
main{max-width:34rem;margin:5vh auto;padding:1.5rem}small{color:#a1d4c3;letter-spacing:.14em;font-weight:bold}
h1{margin:.25em 0;font-size:2rem}p{color:#c4d3cf}label,button,output{display:block;margin-top:1.25rem}
input:not([type=checkbox]),button{font:inherit;border:1px solid #617975;border-radius:.5rem;padding:.7rem;width:100%;margin-top:.35rem;background:#203334;color:inherit}
button{background:#ffcb8b;color:#271b0d;cursor:pointer;font-weight:bold;margin-top:1.5rem}button:disabled{opacity:.6}output{color:#ffdfb9}
details{margin-top:2rem;border:1px solid #ac5b56;padding:1rem;border-radius:.5rem}summary{color:#ffa99e;font-weight:bold;cursor:pointer}#wipe button{background:#ff998e}code{color:#fff;font-size:1rem}
</style>
<main><small>HINTERLANDS / HOST</small><h1>HinterLands Cloud</h1>

${
  restart
    ? `<form id="restart" method="post" autocomplete="off">
<h2>Restart world</h2><p>Players can rejoin immediately. Saves, builds and inventories stay. Loose drops, wild mobs and pending requests disappear.</p>
<label>Restart token<input type="password" required minlength="32" maxlength="256" autocomplete="off"></label>
<label><input type="checkbox" required> I understand this disconnects everyone in this world.</label>
<button>Restart world</button></form>`
    : ''
}
<details open><summary>Wipe world · permanent</summary>
${
  !wipeIssue
    ? `<form id="wipe" method="post" autocomplete="off">
<p>This disconnects all players and starts a new map with a different seed. It permanently deletes every build, chest, claim, team, saved position, inventory and gold balance in the world. There is no undo.</p>
<label>Wipe token<input type="password" required minlength="32" maxlength="256" autocomplete="off"></label>
<label>Type <code id="phrase">WIPE cloud</code> to confirm<input id="typed" type="text" required autocomplete="off" spellcheck="false"></label>
<button>Wipe world</button></form>`
    : `<p><strong>Wipe disabled.</strong> ${wipeIssue}</p>
<p>In Cloudflare, set <code>WIPE_TOKEN</code> as a <strong>Production runtime secret</strong> on thehinterlands, not a build variable. Use a new random 48-character alphanumeric value. Deploy the change and refresh this page.</p>`
}
</details><output role="status"></output></main>
<script nonce="${nonce}">
const result = document.querySelector('output');
const phrase = document.querySelector('#phrase'), typed = document.querySelector('#typed');
let busy = false;
for (const form of document.forms) form.onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  const wiping = form.id === 'wipe';
  const action = wiping ? 'Wipe' : 'Restart';
  if (wiping && typed.value !== phrase.textContent) {
    result.textContent = 'Type the exact confirmation: ' + phrase.textContent;
    return;
  }
  if (!window.confirm(wiping ? 'Permanently erase all progress in HinterLands Cloud? This cannot be undone.' : 'Restart HinterLands Cloud now?')) return;
  const headers = {Authorization: 'Bearer ' + form.querySelector('input[type=password]').value};
  headers['X-Confirm-' + action] = wiping ? typed.value : 'classic';
  busy = true;
  for (const f of document.forms) f.reset();
  for (const control of document.querySelectorAll('button, input')) control.disabled = true;
  result.textContent = 'Requesting ' + form.id + '…';
  try {
    const response = await fetch('/admin/' + form.id + '?world=classic', {
      method:'POST', redirect:'error', credentials:'omit', headers
    });
    if (response.status === 403) { result.textContent = 'Invalid ' + form.id + ' token.'; return; }
    if (!response.ok) throw Error();
    const info = await response.json();
    result.textContent = (wiping ? 'Wiped ' : 'Restarted ') + 'HinterLands Cloud. Players disconnected: ' + info.disconnected + '.' + (wiping ? ' New seed: ' + info.seed + '.' : '');
  } catch { result.textContent = action + ' not confirmed. Check the world before retrying.'; }
  finally { busy = false; for (const control of document.querySelectorAll('button, input')) control.disabled = false; }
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
