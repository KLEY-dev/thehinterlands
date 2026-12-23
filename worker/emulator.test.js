import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import {
  release,
  emulator,
  launchUrl,
} from '../browser/site/android/release.js';

test('WASM launch points to the signed Android package in the same pinned release', async () => {
  const catalog = JSON.parse(await readFile('browser/catalog.json', 'utf8'));
  assert.equal(catalog.format, 1);
  const query = emulator.searchParams;
  assert.equal(emulator.origin, 'https://1vcian.me');
  assert.equal(query.get('net'), 'offline');
  assert.equal(query.get('catalog'), release + 'browser/catalog.json');
  const entry = catalog.apps.find((a) => a.id === query.get('app'));
  assert.equal(entry.package, 'com.ackmi.hinterlands_cloud');
  assert.equal(
    new URL(entry.apk, query.get('catalog')).href,
    release + 'Hinterlands.apk',
  );
  const apk = await readFile('Hinterlands.apk');
  assert.equal(entry.size, apk.length);
  assert.equal(entry.sha256, createHash('sha256').update(apk).digest('hex'));
});

test('GET /play serves the launcher without granting game access', async (t) => {
  const mf = new Miniflare({
    modules: true,
    modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    scriptPath: 'worker/index.js',
    compatibilityDate: '2026-03-01',
    compatibilityFlags: ['nodejs_compat'],
    durableObjects: {
      WORLDS: { className: 'HinterlandsWorld', useSQLite: true },
    },
    bindings: { WORLD_PASSWORD: 'private' },
    serviceBindings: {
      ASSETS: (request) => new Response(new URL(request.url).pathname),
    },
  });
  t.after(() => mf.dispose());
  const base = 'https://game.test';
  for (const path of [
    '/native/',
    '/native/game.js',
    '/native/assets/assets/data/localization/txt_ENG.bin',
  ]) {
    assert.equal(await (await mf.dispatchFetch(base + path)).text(), path);
  }
  assert.equal(
    await (await mf.dispatchFetch(base + '/play?world=legacy')).text(),
    '/',
  );
  assert.equal(
    await (await mf.dispatchFetch(base + '/android/launcher.js')).text(),
    '/android/launcher.js',
  );
  assert.equal(
    (
      await mf.dispatchFetch(base + '/play', {
        headers: { Upgrade: 'websocket' },
      })
    ).status,
    403,
  );
  assert.equal(
    (await (await mf.dispatchFetch(base + '/health')).json()).online,
    0,
  );
});

test('Firefox avoids parallel workers; compatibility mode keeps the pinned APK and profile', () => {
  const firefox = 'Mozilla/5.0 Gecko/20100101 Firefox/162.0';
  const chrome = 'Mozilla/5.0 Chrome/143.0.0.0';
  const single = new URL(emulator);
  single.searchParams.set('cpus', '1');
  assert.equal(launchUrl(firefox).href, single.href);
  assert.equal(launchUrl(chrome, true).href, single.href);
  assert.equal(launchUrl(chrome).searchParams.get('cpus'), '2');
  assert.equal(launchUrl(firefox, false).href, emulator.href);
});
