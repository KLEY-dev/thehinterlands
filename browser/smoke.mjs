// Opt-in real Android integration test. Uses the same public URL as /play.
import { chromium, firefox } from 'playwright-core';
import { PNG } from 'pngjs';
import { setTimeout as wait } from 'node:timers/promises';
import { launchUrl } from './site/android/release.js';

// A private tab caps OPFS well below the size of Android's disk cache.
const useFirefox = process.env.BROWSER === 'firefox';
const browser = useFirefox
  ? await firefox.launchPersistentContext('', {
      headless: false,
      viewport: { width: 1024, height: 720 },
      firefoxUserPrefs: { 'webgl.force-enabled': true },
    })
  : await chromium.launchPersistentContext('', {
      channel: 'chrome',
      viewport: { width: 1024, height: 720 },
      args: [
        '--enable-unsafe-swiftshader',
        '--use-angle=swiftshader',
        '--disable-dev-shm-usage',
      ],
    });
const page = browser.pages()[0];
const report = (s) =>
  console.log(
    '::notice::' +
      String(s)
        .replace(/[\r\n%]/g, ' ')
        .slice(0, 400),
  );
const shell = (cmd) =>
  page.evaluate(
    async (command) => (await window.vetroAndroid.shell(command)).stdout,
    cmd,
  );
const focus = () => shell('dumpsys window | grep mCurrentFocus');
const frames = () => page.evaluate(() => window.vetroState.perf.frames);
page.on('console', (msg) => {
  if (msg.type() === 'error') console.warn(msg.text().slice(0, 180));
});
try {
  const emulator = launchUrl(await page.evaluate(() => navigator.userAgent));
  report(`Requested cores: ${emulator.searchParams.get('cpus')}`);
  await page.goto(emulator.href, {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  // The isolation service worker may refresh the tab once during boot.
  await page.waitForFunction(
    () => {
      const phase = window.vetroCatalog?.state().apps[0]?.phase;
      return (
        phase === 'failed' ||
        (phase === 'installed' &&
          !window.vetroState.covered &&
          window.vetroAndroid.state().adb.state === 'ready')
      );
    },
    null,
    { polling: 2500, timeout: 480000 },
  );
  const message = await page.locator('#progress-line').textContent();
  report(message.trim());
  if (
    await page.evaluate(
      () => window.vetroCatalog.state().apps[0].phase !== 'installed',
    )
  )
    throw Error('APK not installed');
  await wait(15000);
  let current = await focus();
  report(current);
  // The Play button is in the left third of BackupActivity on a 960x600 tablet.
  for (const y of [343, 365]) {
    if (!current.includes('BackupActivity')) break;
    await shell(`input tap 176 ${y}`);
    await wait(30000);
    current = await focus();
    report(current);
  }
  // A fresh Android 15 user sees the system's fullscreen tutorial. It
  // takes focus from the game until the user presses the Got it button.
  await wait(65000);
  current = await focus();
  if (current.includes('ImmersiveModeConfirmation')) {
    const xml = await shell(
      'uiautomator dump /data/local/tmp/tutorial.xml >/dev/null && cat /data/local/tmp/tutorial.xml',
    );
    const bounds = xml.match(
      /<node[^>]*(?:text="Got it"|class="android.widget.Button")[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/i,
    );
    if (bounds) {
      const [, x, y, x2, y2] = bounds.map(Number);
      await shell(
        `input tap ${Math.round((x + x2) / 2)} ${Math.round((y + y2) / 2)}`,
      );
    } else await shell('input keyevent TAB ENTER');
    await wait(20000);
    if ((await focus()).includes('ImmersiveModeConfirmation')) {
      await shell('input keyevent DPAD_DOWN DPAD_CENTER');
      await wait(15000);
    }
  }
  const before = await frames();
  await wait(12000);
  const after = await frames();
  const png = PNG.sync.read(await page.screenshot({ path: 'android.png' }));
  // Sample only the middle of the guest, excluding the bezel and Android bars.
  const colors = new Set();
  let lit = 0;
  for (let y = 120; y < 590; y += 2)
    for (let x = 110; x < 914; x += 2) {
      const i = 4 * (y * png.width + x),
        r = png.data[i],
        g = png.data[i + 1],
        b = png.data[i + 2];
      if (Math.max(r, g, b) > 60) lit++;
      colors.add((r >> 4) * 256 + (g >> 4) * 16 + (b >> 4));
    }
  current = await focus();
  report(current);
  report(
    `Guest display: ${after - before} frame updates in 12 s; ${colors.size} quantized colors, ${lit} non-dark samples.`,
  );
  report(
    await shell(
      'dumpsys SurfaceFlinger --list | grep -i hinterlands | head -4',
    ),
  );
  if (
    !current.includes('com.ackmi.the_hinterlands.MainActivity') ||
    colors.size < 24 ||
    lit < 500 ||
    after <= before
  )
    throw Error('No active game display confirmed');
} catch (e) {
  report(e.message);
  await page.screenshot({ path: 'android.png' }).catch(() => {});
  throw e;
} finally {
  await browser.close();
}
