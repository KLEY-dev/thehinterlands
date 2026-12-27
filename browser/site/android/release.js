// Pin both files to one revision: the catalog's size and digest must identify
// exactly the Android binary that Vetro passes to Package Manager.
export const release =
  'https://raw.githubusercontent.com/KLEY-dev/thehinterlands/3937a0a8a7495eee16a44c4353b09402ad3b46fa/';
export const emulator = new URL('https://1vcian.me/Vetro/app/');
emulator.search = new URLSearchParams({
  embed: '1',
  cpus: '2',
  profile: 'tablet-light',
  app: 'hinterlands-live-111-b3c0fd2f',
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
