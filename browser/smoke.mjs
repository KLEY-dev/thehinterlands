// End-to-end test on a fresh desktop Chrome profile. No account or saved world.
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
const {
  apps: [app],
} = JSON.parse(readFileSync(new URL('catalog.json', import.meta.url)));
const catalog = `https://raw.githubusercontent.com/KLEY-dev/thehinterlands/${process.env.GITHUB_SHA}/browser/catalog.json`;
const url = new URL('https://1vcian.me/Vetro/app/');
url.search = new URLSearchParams({
  embed: '1',
  cpus: '2',
  profile: 'tablet-light',
  app: app.id,
  catalog,
  net: 'offline',
});
const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--enable-unsafe-swiftshader',
    '--use-angle=swiftshader',
    '--disable-dev-shm-usage',
  ],
});
const page = await browser.newPage({ viewport: { width: 1024, height: 720 } });
const report = (s) =>
  console.log(
    '::notice::' +
      String(s)
        .replace(/[\r\n%]/g, ' ')
        .slice(0, 340),
  );
try {
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const sh = (cmd) =>
    page.evaluate(
      async (command) => (await window.vetroAndroid.shell(command)).stdout,
      cmd,
    );
  let retries = 0;
  const start = Date.now();
  let ready = false;
  while (Date.now() - start < 480000) {
    await wait(15000);
    const state = await page
      .evaluate(() => ({
        message: document.getElementById('progress-line')?.textContent,
        phase: window.vetroCatalog?.state().apps[0]?.phase,
        covered: window.vetroState?.covered,
        adb: window.vetroAndroid?.state().adb.state,
      }))
      .catch(() => null);
    report(JSON.stringify(state));
    if (
      state?.phase === 'installed' &&
      !state.covered &&
      state.adb === 'ready'
    ) {
      ready = true;
      break;
    }
    if (state?.phase === 'failed') {
      report(
        await sh(
          'ls -l /system/bin/pm; command -v pm; getprop sys.boot_completed; df -h /data',
        ),
      );
      if (++retries > 1) break;
      await page.evaluate((id) => {
        window.postMessage(
          { type: 'vetro:open-app', app: id },
          location.origin,
        );
      }, app.id);
    }
  }
  if (!ready) throw Error('Android did not confirm installation and launch');
  const focus = () => sh('dumpsys window | grep mCurrentFocus');
  await wait(12000);
  let current = await focus();
  report(current);
  if (current.includes('BackupActivity')) {
    await sh('input tap 176 365');
    await wait(25000);
    current = await focus();
    report(current);
    if (current.includes('BackupActivity')) {
      await sh('input tap 176 343');
      await wait(25000);
      current = await focus();
      report(current);
    }
  }
  await wait(20000);
  current = await focus();
  report(current);
  if (!current.includes('MainActivity')) {
    report(await sh('logcat -d -s AndroidRuntime:E | tail -12'));
    throw Error('Game activity not confirmed');
  }
  report(
    await sh(
      'dumpsys gfxinfo com.ackmi.hinterlands_cloud | grep -i frames | head -3',
    ),
  );
} catch (e) {
  report(e.message);
  throw e;
} finally {
  await browser.close();
}
