(() => {
  const root = document.documentElement;
  const button = document.querySelector('#fullscreen');
  const hint = document.querySelector('#hint');
  const touch = navigator.maxTouchPoints > 0;
  const installed =
    navigator.standalone ||
    matchMedia('(display-mode: standalone)').matches ||
    matchMedia('(display-mode: fullscreen)').matches;
  if (installed) return;

  const active = () =>
    document.fullscreenElement || document.webkitFullscreenElement;
  const request = root.requestFullscreen || root.webkitRequestFullscreen;
  let timer;
  function unavailable() {
    hint.textContent = touch
      ? 'Fullscreen unavailable in this tab. Choose Add to Home Screen in Share or the browser menu, then open the game from its icon.'
      : 'Fullscreen blocked. Try opening the game in its own tab or using F11.';
    clearTimeout(timer);
    timer = setTimeout(() => (hint.textContent = ''), 6500);
  }

  function update() {
    button.hidden = !!active(); // Leave via the system Back gesture or Escape.
    if (!active()) return;
    hint.textContent = '';
    if (touch && screen.orientation?.lock) {
      // Some browsers permit fullscreen but not an orientation lock.
      screen.orientation.lock('landscape').catch(() => {});
    }
  }
  // Activation belongs to this document, not the launcher that linked to it.
  // Try once on touch release; don't trap players who deliberately exit.
  let attempted = false;
  async function enter() {
    attempted = true;
    button.blur();
    if (active()) return;
    if (!request) return unavailable();
    try {
      await request.call(root, { navigationUI: 'hide' });
    } catch {
      unavailable();
    }
  }
  document.addEventListener('fullscreenchange', update);
  document.addEventListener('webkitfullscreenchange', update);
  document.addEventListener('webkitfullscreenerror', unavailable);
  button.addEventListener('click', enter);
  document.querySelector('#canvas').addEventListener(
    'pointerup',
    (event) => {
      if (!attempted && event.pointerType === 'touch' && event.isPrimary)
        enter();
    },
    true,
  );
  update();
})();
