import { identity, login, protocols } from './auth.js';
const $ = (s) => document.querySelector(s);
const legacy = new URLSearchParams(location.search).get('world') === 'legacy',
  query = legacy ? '?world=legacy' : '';
if (legacy) $('#world').textContent = 'Legacy World';
const dialog = $('dialog');
function modal(title) {
  $('#heading').textContent = title;
  $('#content').replaceChildren();
  if (!dialog.open) dialog.showModal();
  return $('#content');
}
function help() {
  modal('How to play').append($('#instructions').content.cloneNode(true));
}
$('.help').onclick = help;
$('#close').onclick = () => dialog.close();
let muted = false;
function sound(name) {
  if (!muted) {
    const clip = new Audio('/client/' + name + '.mp3');
    clip.volume = 0.25;
    clip.play().catch(() => {});
  }
}
$('#audio').onclick = () => {
  muted = $('#audio').classList.toggle('off');
  sound('collectable_collected');
};
$('#expand').hidden = !document.fullscreenEnabled;
$('#expand').onclick = () =>
  document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen();
for (let i = 0; i < 34; i++) {
  const mote = document.createElement('i');
  mote.style.cssText = `left:${Math.random() * 100}%;top:${58 + Math.random() * 60}%;animation-delay:-${Math.random() * 7}s`;
  $('#motes').append(mote);
}
const pick = (a) => a[Math.floor(Math.random() * a.length)];
$('#diceBtn').onclick = () => {
  $('#name').value =
    pick([
      'Copper',
      'Pine',
      'Moon',
      'Iron',
      'Frost',
      'Ash',
      'Sky',
      'Amber',
      'Sun',
      'Oak',
    ]) +
    pick([
      'Scout',
      'Ranger',
      'Miner',
      'Hawk',
      'Fox',
      'Finch',
      'Wolf',
      'Fern',
      'Badger',
      'Bear',
    ]) +
    Math.floor(Math.random() * 100);
};
try {
  $('#name').value = localStorage.getItem('character') || '';
} catch {}
async function refresh() {
  try {
    const info = await (await fetch('/health' + query)).json();
    $('#status').textContent = `${info.online} / ${info.capacity} online`;
    $('#password').hidden = !info.passwordRequired;
    $('#password').required = info.passwordRequired;
    $('.server').classList.add('online');
    return info;
  } catch {
    $('#status').textContent = 'Offline';
    $('.server').classList.remove('online');
  }
}
refresh();
setInterval(() => {
  if (!$('#lobby').hidden) refresh();
}, 30000);
function playing(active) {
  $('#lobby').hidden = active;
  for (const id of ['game', 'pause', 'bag', 'talk'])
    $('#' + id).hidden = !active;
}
$('#login').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('#name').value.trim();
  if (!name) {
    $('#error').textContent = 'Choose a character name.';
    return;
  }
  if ($('#join').disabled) return;
  $('#join').disabled = true;
  $('#joinText').textContent = 'Connecting…';
  $('#error').textContent = '';
  let socket, game;
  function finish(error) {
    game?.stop();
    dialog.close();
    playing(false);
    $('#join').disabled = false;
    $('#joinText').textContent = 'Play now';
    $('#error').textContent = error;
    refresh();
  }
  try {
    if (!crypto.subtle) throw Error('Open the game over HTTPS to sign in.');
    const info = await refresh();
    if (!info) throw Error('World unavailable. Try again.');
    if (info.passwordRequired && !$('#password').value)
      throw Error('Enter the world password.');
    const [{ createGame }, keys] = await Promise.all([
      import('./game.js'),
      identity(),
    ]);
    const url = new URL('/play' + query, location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    socket = new WebSocket(url, protocols($('#password').value));
    const send = (kind, data = {}) => {
      if (socket.readyState === 1)
        socket.send(kind + '\n' + JSON.stringify(data));
    };
    socket.onmessage = async ({ data }) => {
      try {
        const [kind, json] = data.split('\n'),
          d = JSON.parse(json);
        if (kind === 'Ready') {
          game = createGame({
            id: d,
            name,
            send,
            sound,
            help,
            modal,
            leave: () => socket.close(1000, 'Leave'),
          });
          send('Login');
        } else if (kind === 'Login')
          send('Login', await login(keys, name, d.nonce));
        else if (kind === 'Finished') {
          playing(true);
          game.start();
          sound('collectable_collected');
          try {
            localStorage.setItem('character', name);
          } catch {}
        } else game.receive(kind, d);
      } catch (err) {
        console.error(err);
        socket.close(4000, 'Could not load world.');
      }
    };
    socket.onclose = (e) =>
      finish(
        e.code === 1000
          ? ''
          : e.code === 4002
            ? 'Name or account already online, or invalid login.'
            : e.reason ||
              'Connection failed. Check password, capacity and network.',
      );
  } catch (err) {
    console.error(err);
    finish(err.message || 'Allow browser storage to sign in.');
  }
};
