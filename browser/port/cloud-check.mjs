// Start a disposable local Worker on port 8791 first. Never use a live account.
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const origin = 'http://localhost:8791';
const errors = [];
await mkdir('browser/port/build', { recursive: true });
async function join(label) {
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  browsers.push(browser);
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (
      /Tracking page name|Chat: HandleText|HinterLands:|Cloud connection closed|Cloud message error|Stuck in while loop/.test(
        m.text(),
      )
    )
      console.log(label, m.text().slice(0, 180));
    if (
      /Cloud message error|UnsupportedOperationException|Cloud connection closed/.test(
        m.text(),
      )
    )
      errors.push(m.text());
  });
  const packets = new Set();
  let id,
    peerHealth = 100;
  page.on('websocket', (ws) =>
    ws.on('framereceived', ({ payload }) => {
      const kind = payload.split('\n', 1)[0];
      packets.add(kind);
      if (kind === 'Ready') id = JSON.parse(payload.split('\n')[1]);
      if (kind === 'PlayerStats')
        peerHealth = JSON.parse(payload.split('\n')[1]).health;
      if (kind === 'NetText2' && payload.includes('HelloCloud'))
        packets.add('chat');
    }),
  );
  const menu = page.waitForEvent('console', {
    predicate: (m) => m.text().includes('menu initialized'),
    timeout: 90000,
  });
  await page.goto(origin + '/native/?check');
  await menu;
  const frames = (count) =>
    page.evaluate(async (n) => {
      while (n-- > 0) await new Promise(requestAnimationFrame);
    }, count);
  await frames(45);
  await page.waitForTimeout(1200);
  const tap = async (x, y) => {
    await page.mouse.click(x, y, { delay: 360 });
    await frames(20);
    await page.waitForTimeout(750);
  };
  await tap(480, 291); // Multi Player
  await tap(530, 360); // Play Game
  await tap(473, 547); // Create a new character in this empty browser
  await tap(915, 555);
  await tap(915, 555);
  await page
    .waitForFunction(() => window.hlCloud.status.capacity === 12, null, {
      timeout: 7000,
    })
    .catch(async (error) => {
      await page.screenshot({ path: 'browser/port/build/menu-failure.png' });
      throw error;
    });
  await tap(125, 220); // select Cloud
  await tap(920, 552);
  await page.waitForFunction(
    () => window.hudState && window.playerPosition?.x > 0,
    null,
    { timeout: 45000 },
  );
  for (const kind of ['Ready', 'Login', 'QuadWithRects', 'Bag', 'Finished'])
    assert(packets.has(kind), kind);
  console.log(label, 'joined');
  return { page, packets, tap, id, health: () => peerHealth };
}
const browsers = [];
try {
  const a = await join('first');
  const b = await join('second');
  assert.equal((await (await fetch(origin + '/health')).json()).online, 2);
  assert.notEqual(
    await a.page.evaluate(() => hlCloud.identity),
    await b.page.evaluate(() => hlCloud.identity),
  );
  for (const client of [a, b]) assert(client.packets.has('PlayerInitial'));
  let map;
  for (const [key, panel] of [
    ['e', 'inventory'],
    ['c', 'crafting'],
    ['Tab', 'map'],
  ]) {
    await b.page.keyboard.press(key);
    await b.page.waitForFunction((name) => window.hudState[name], panel);
    if (panel === 'map') map = await b.page.screenshot();
    // Route a controlled hit between the two local test players. The victim
    // must report lost HP while the panel is still open, not after closing.
    await b.page.waitForTimeout(1800);
    const before = a.health();
    await a.page.evaluate((id) => {
      window.hlCloud.send(
        'PlayerPVPDamage\n' + JSON.stringify({ id, dir: 1, damage: 15 }),
      );
    }, b.id);
    for (let i = 0; i < 50 && a.health() >= before; i++)
      await b.page.waitForTimeout(100);
    assert(a.health() < before, `No HP loss during ${panel}`);
    assert(await b.page.evaluate((name) => window.hudState[name], panel));
    console.log('Cloud hit during', panel, before, '->', a.health());
    await b.page.keyboard.press(key);
    await b.page.waitForFunction((name) => !window.hudState[name], panel);
    console.log('Cloud: toggled', panel);
  }
  async function chat({ tap, page }, message) {
    await tap(19, 335);
    const input = page.locator('#text_input input').first();
    for (let i = 0; i < 3 && !(await input.isVisible()); i++)
      await tap(450, 403);
    await input.fill(message, { timeout: 5000 });
    await page.keyboard.press('Enter');
  }
  await chat(b, 'HelloCloud');
  await b.page.waitForTimeout(1300);
  assert(a.packets.has('chat'));
  console.log('Two signed browser players saw each other and exchanged chat');
  const peer = await b.page.screenshot();
  await browsers.pop().close();
  await a.page.waitForTimeout(700);
  const death = a.page.waitForEvent('console', {
    predicate: (m) => m.text().includes('player newly dead'),
    timeout: 15000,
  });
  await chat(a, '/kill');
  await death;
  await a.page.waitForTimeout(320);
  const damage = await a.page.screenshot();
  assert.deepEqual(errors, []);
  // Writing to the watched directory while connected restarts local Wrangler.
  await writeFile('browser/port/build/damage.png', damage);
  await writeFile('browser/port/build/peer.png', peer);
  await writeFile('browser/port/build/map.png', map);
} finally {
  for (const browser of browsers) await browser.close();
}
