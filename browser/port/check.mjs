import { checkBackup } from './backup-check.mjs';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { once } from 'node:events';

const root = resolve('browser/port/build/dist/webapp');
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = resolve(
    root,
    '.' +
      decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname),
  );
  try {
    if (!path.startsWith(root + '/')) throw Error('Outside bundle');
    const data = await readFile(path);
    const types = {
      '.js': 'text/javascript',
      '.html': 'text/html',
      '.css': 'text/css',
      '.wasm': 'application/wasm',
      '.webmanifest': 'application/manifest+json',
    };
    res.writeHead(200, {
      'Content-Type': types[extname(path)] || 'application/octet-stream',
    });
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  const messages = new Set();
  const log = (text) => {
    if (messages.has(text)) return;
    messages.add(text);
    const prefix = /^(Toggled|APK |Reopened|Error|page\.|\{)/.test(text)
      ? '::notice::'
      : '';
    console.log(prefix + text.slice(0, 1200).replace(/[\r\n%]/g, ' '));
  };
  page.on('console', (m) => {
    if (m.type() === 'error' || /HinterLands:|Exception|Error/.test(m.text()))
      log(m.text());
  });
  page.on('pageerror', (e) => log(e.stack || e.message));
  page.on('response', (r) => {
    if (!r.ok()) log(`${r.status()} ${r.url()}`);
  });
  const url = `http://127.0.0.1:${server.address().port}/`;
  const reference = (
    await readFile('browser/port/build/reference.txt', 'utf8')
  ).trim();
  const physics = page.waitForEvent('console', {
    predicate: (m) => m.text().startsWith('HinterLands: physics '),
    timeout: 15000,
  });
  await page.goto(url + '?parity');
  if ((await physics).text() !== reference)
    throw Error('APK physics vector mismatch');
  log('12 JVM and browser knockback vectors match');
  await page.goto(url + '?check');
  try {
    if (!messages.has('HinterLands: menu initialized'))
      await page.waitForEvent('console', {
        predicate: (m) => m.text() === 'HinterLands: menu initialized',
        timeout: 45000,
      });
    await page.waitForTimeout(2200);
    await page.screenshot({ path: 'menu.png' });
    const tap = async (x, y) => {
      await page.mouse.click(x, y, { delay: 350 });
      await page.waitForTimeout(1400);
    };
    // Touch the real APK controls, never set game state through the test hook.
    await tap(480, 362); // Single Player
    await tap(528, 438); // Play Game
    await tap(473, 547); // Create
    await tap(915, 555); // Save character
    await tap(915, 555); // Select character
    await tap(479, 202); // Create World
    await page.locator('#text_input input').first().fill('Forest');
    await tap(603, 355);
    await page.waitForTimeout(4000);
    await tap(916, 555);
    await page.waitForFunction(
      () => window.playerPosition?.x > 0 && window.playerPosition.y > 0,
      null,
      { timeout: 45000 },
    );
    await page.waitForFunction(() => window.hudState?.zoom > 0);
    await page.waitForTimeout(5500);
    const before = await page.evaluate(() => window.playerPosition);
    await page.mouse.move(90, 505);
    await page.mouse.down();
    await page.mouse.move(154, 505, { steps: 5 });
    await page.waitForTimeout(1500);
    await page.mouse.up();
    const after = await page.evaluate(() => window.playerPosition);
    log(`APK joystick: ${JSON.stringify(before)} to ${JSON.stringify(after)}`);
    if (before.x === after.x) throw Error('No player motion detected');
    await page.keyboard.press('Control+s');
    await page.waitForFunction(
      () =>
        !window.hlSaves.requested &&
        window.hlSaves.paths.some((p) => p.endsWith('.plr')) &&
        window.hlSaves.paths.some((p) => p.includes('/Forest/')),
      null,
      { timeout: 10000 },
    );
    await page.waitForTimeout(1200);
    const restored = page.waitForEvent('console', {
      predicate: (m) => m.text() === 'HinterLands: menu initialized',
      timeout: 60000,
    });
    await page.reload();
    await restored;
    await page.waitForTimeout(2200);
    await tap(480, 362);
    await tap(528, 438);
    await tap(915, 555);
    await tap(916, 555);
    await page.waitForFunction(
      () => window.playerPosition?.x > 0 && window.playerPosition.y > 0,
      null,
      { timeout: 30000 },
    );
    log('Reopened saved character and world after reload');
    const hud = (predicate, value) =>
      page.waitForFunction(predicate, value, { timeout: 5000 });
    await hud(() => window.hudState?.zoom > 0);
    await page.keyboard.press('e');
    await hud(() => window.hudState.inventory);
    await page.keyboard.press('e');
    await hud(() => !window.hudState.inventory);
    for (const [key, panel] of [
      ['c', 'crafting'],
      ['Tab', 'map'],
    ]) {
      await page.keyboard.down(key);
      await hud((name) => window.hudState[name], panel);
      await page.keyboard.down(key); // repeat must not toggle the panel closed
      await page.keyboard.up(key);
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      if (!(await page.evaluate((name) => window.hudState[name], panel)))
        throw Error(panel + ' closed on repeat');
      await page.keyboard.press(key);
      await hud((name) => !window.hudState[name], panel);
      log('Toggled ' + panel + ' with ' + key);
    }
    await page.keyboard.down('f');
    await hud(() => window.hudState.shield);
    for (const button of ['left', 'right']) {
      await page.mouse.move(530, 280);
      await page.mouse.down({ button });
      await checkGuard();
      await page.mouse.up({ button });
      await checkGuard();
    }
    async function checkGuard() {
      await page.evaluate(async () => {
        for (let frame = 0; frame < 6; frame++) {
          await new Promise(requestAnimationFrame);
          const { shield, light, heavy } = window.hudState;
          if (!shield || light || heavy !== -1)
            throw Error(
              'Attack while blocking: ' + JSON.stringify(window.hudState),
            );
        }
      });
    }
    log('APK shield prevented light and heavy attacks');
    await page.keyboard.up('f');
    await hud(() => !window.hudState.shield);
    await page.mouse.move(530, 280);
    const zoom = await page.evaluate(() => window.hudState.zoom);
    await page.mouse.wheel(0, 120);
    await hud((before) => window.hudState.zoom < before, zoom);
    const out = await page.evaluate(() => window.hudState.zoom);
    await page.mouse.wheel(0, -120);
    await hud((before) => window.hudState.zoom > before, out);
    for (const slot of [2, 3, 1]) {
      await page.keyboard.press(String(slot));
      await page.keyboard.press(String(slot));
      await hud((key) => window.hudState.slot === key, slot);
    }
    await page.keyboard.press('1');
    await hud(() => window.hudState.slot === 0);
    await page.mouse.click(530, 280);
    await hud(() => window.hudState.light);
    await hud(
      () => window.hudState.item === -32741 && window.hudState.damage === 3.5,
    );
    log('APK wooden sword damage: 3.5 before attack multipliers');
    await hud(() => !window.hudState.light);
    await page.mouse.click(530, 280, { button: 'right' });
    await hud(() => window.hudState.heavy !== -1);
    log(
      'APK inventory, shield, wheel, all three pickers and sword attacks passed',
    );
    if ([...messages].some((m) => m.includes('KryoException')))
      throw Error('Serialization failed');
  } catch (error) {
    log(String(error.stack || error));
    log(
      await page.evaluate(() =>
        JSON.stringify({
          position: window.playerPosition,
          hud: window.hudState,
          active: document.activeElement.tagName,
        }),
      ),
    );
    throw error;
  } finally {
    await page.screenshot({ path: 'world.png' });
  }
  await page.close();
  const mobile = await browser.newPage({
    viewport: { width: 844, height: 390 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const ready = mobile.waitForEvent('console', {
    predicate: (m) => m.text() === 'HinterLands: menu initialized',
    timeout: 45000,
  });
  await mobile.goto(url);
  await ready;
  const fullscreen = () =>
    mobile.waitForFunction(
      () => {
        const rect = document.querySelector('#canvas').getBoundingClientRect();
        return (
          document.fullscreenElement === document.documentElement &&
          document.querySelector('#fullscreen').hidden &&
          rect.width === innerWidth &&
          rect.height === innerHeight
        );
      },
      null,
      { timeout: 5000 },
    );
  await mobile.touchscreen.tap(90, 165);
  await fullscreen();
  await mobile.evaluate(() => document.exitFullscreen());
  await mobile.waitForSelector('#fullscreen');
  await mobile.touchscreen.tap(90, 165);
  await mobile.tap('#fullscreen', { timeout: 5000 });
  await fullscreen();
  log('APK mobile fullscreen entry, exit and manual re-entry passed');
  await checkBackup(mobile);
  log('APK ↔ browser backup, integrity, re-export and Cloud proof passed');
} finally {
  await browser.close();
  server.close();
}
