// Pin both files to one revision: the catalog's size and digest must identify
// exactly the Android binary that Vetro passes to Package Manager.
export const release =
  'https://raw.githubusercontent.com/KLEY-dev/thehinterlands/09d249b8d8421d998f7614c08e265a6afdf4c57b/';
export const emulator = new URL('https://1vcian.me/Vetro/app/');
emulator.search = new URLSearchParams({
  embed: '1',
  cpus: '2',
  profile: 'tablet-light',
  app: 'hinterlands-cloud-110-76d11c53',
  catalog: release + 'browser/catalog.json',
  net: 'offline',
});

// Vetro's parallel core worker can stop in Firefox (vetro.mjs:1585).
// Keep the same tablet and storage, but use the non-threaded WASM build.
export function launchUrl(userAgent, singleCore = /Firefox\//i.test(userAgent)) {
  const url = new URL(emulator);
  if (singleCore) url.searchParams.set('cpus', '1');
  return url;
}
