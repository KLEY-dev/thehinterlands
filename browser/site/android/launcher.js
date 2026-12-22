import { release, emulator } from './release.js';
const help = document.querySelector('dialog');
document.querySelector('#help').onclick = () => help.showModal();
document.querySelector('#download').href = release + 'Hinterlands.apk';
document.querySelector('#start').onclick = () => {
  // Open top-level so Android can use the browser's persistent filesystem
  // and WebAssembly threads even when the launcher is itself in a preview.
  if (window === window.top) location.assign(emulator.href);
  else window.open(emulator.href, '_blank', 'noopener,noreferrer');
};
