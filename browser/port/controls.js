// Collect edges between animation frames. Never turn key repeat into a double tap.
window.hlInput = (() => {
  let last = 0, time = 0, pending = false, release;
  const input = {
    keys: [], menuKeys: false, wheel: 0, shield: false, mouse: false,
    endFrame() {
      pending = false;
      if (release) {
        const up = release;
        release = null;
        up.target.dispatchEvent(new MouseEvent('mouseup', up));
      }
    },
  };
  addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.target.isContentEditable ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.code === 'Tab') {
      if (!input.menuKeys || e.shiftKey || !/^(CANVAS|BODY)$/.test(e.target.tagName)) return;
      e.preventDefault(); // Keep focus in the game, including during key repeat.
      if (!e.repeat) input.keys.push(6);
    }
    if (e.repeat) return;
    if (e.code === 'KeyC') input.keys.push(5);
    if (e.code === 'KeyF') input.shield = true;
    if (e.code === 'KeyE') input.keys.push(4);
    const slot = /^(Digit|Numpad)[123]$/.test(e.code) ? Number(e.code.slice(-1)) : 0;
    const twice = slot && slot === last && e.timeStamp - time <= 350;
    if (slot) input.keys.push(twice ? -slot : slot);
    last = twice ? 0 : slot;
    time = e.timeStamp;
  }, true);
  addEventListener('keyup', e => { if (e.code === 'KeyF') input.shield = false; }, true);
  addEventListener('wheel', e => {
    if (e.target.tagName !== 'CANVAS' || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation(); // WebInput calls the newer scrolled(float,float), not the APK's scrolled(int).
    input.wheel = Math.max(-8, Math.min(8, input.wheel + Math.sign(e.deltaY)));
  }, { capture: true, passive: false });
  addEventListener('contextmenu', e => { if (e.target.tagName === 'CANVAS') e.preventDefault(); });
  // WebInput polls button state. Keep sub-frame clicks down through one render.
  addEventListener('mousedown', e => {
    if (e.target.tagName !== 'CANVAS') return;
    input.endFrame();
    pending = input.mouse = true;
  }, true);
  addEventListener('mouseup', e => {
    if (pending) {
      release = e;
      e.stopPropagation();
    } else input.mouse = false;
  }, true);
  addEventListener('blur', () => {
    input.keys.length = input.wheel = last = 0;
    input.shield = false;
    input.endFrame();
    if (input.mouse) for (const button of [0, 1, 2]) document.dispatchEvent(new MouseEvent('mouseup', {button}));
  });
  return input;
})();
