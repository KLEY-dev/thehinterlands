import { release, launchUrl } from './release.js';
const help = document.querySelector('#help-dialog');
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

const share = document.querySelector('#share-dialog');
const copy = document.querySelector('#copy-link');
document.querySelector('#share').onclick = () => {
  copy.textContent = 'Copy link';
  share.showModal();
};
copy.onclick = async () => {
  const link = document.querySelector('#game-link');
  try {
    await navigator.clipboard.writeText(link.href);
    copy.textContent = 'Link copied!';
  } catch {
    window.getSelection().selectAllChildren(link);
    copy.textContent = 'Select and copy the link above';
  }
};
