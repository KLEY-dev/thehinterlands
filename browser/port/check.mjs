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
      '.wasm': 'application/wasm',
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
    console.log('::notice::' + text.slice(0, 1200).replace(/[\r\n%]/g, ' '));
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
  await page.goto(url);
  try {
    if (!messages.has('HinterLands: menu initialized'))
      await page.waitForEvent('console', {
        predicate: (m) => m.text() === 'HinterLands: menu initialized',
        timeout: 45000,
      });
  } finally {
    await page.screenshot({ path: 'menu.png' });
  }
} finally {
  await browser.close();
  server.close();
}
