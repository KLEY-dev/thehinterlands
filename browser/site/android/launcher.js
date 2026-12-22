import { release, launchUrl } from './release.js';
const help = document.querySelector('dialog');
document.querySelector('#help').onclick = () => help.showModal();
document.querySelector('#download').href = release + 'Hinterlands.apk';
const compatibility = document.querySelector('#single-core');
compatibility.checked =
  launchUrl(navigator.userAgent).searchParams.get('cpus') === '1';
document.querySelector('#start').onclick = () => {
  const emulator = launchUrl(navigator.userAgent, compatibility.checked);
  // Open top-level so Android can use the browser's persistent filesystem
  // and WebAssembly threads even when the launcher is itself in a preview.
  if (window === window.top) location.assign(emulator.href);
  else window.open(emulator.href, '_blank', 'noopener,noreferrer');
};
