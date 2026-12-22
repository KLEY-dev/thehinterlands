// Pin both files to one revision: the catalog's size and digest must identify
// exactly the Android binary that Vetro passes to Package Manager.
export const release =
  'https://raw.githubusercontent.com/KLEY-dev/thehinterlands/37aa5ddc93bf3ddd4b94322cad5f3897f57d79ac/';
export const emulator = new URL('https://1vcian.me/Vetro/app/');
emulator.search = new URLSearchParams({
  embed: '1',
  cpus: '2',
  profile: 'tablet-light',
  app: 'hinterlands-cloud-108-c48c941b',
  catalog: release + 'browser/catalog.json',
  net: 'offline',
});
