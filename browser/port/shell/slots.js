// Only consume a finger that started on a picker. Leave the stick, combat and
// scrolling long, open lists to the APK. Queue edges even between two renders.
(() => {
  const canvas = document.querySelector('#canvas');
  const fingers = new Map();
  const slots = (window.hlSlots = {
    bounds: [],
    queue: [],
    reset() {
      this.bounds.length = this.queue.length = 0;
      for (const gesture of fingers.values()) gesture.cancelled = true;
    },
  });
  function handle(type, touch, rect) {
    const id = touch.identifier;
    const x = (touch.clientX - rect.left) / rect.width;
    const y = (rect.bottom - touch.clientY) / rect.height;
    if (type === 'touchstart') {
      const key = slots.bounds.findIndex(
        (b) =>
          b &&
          b.width &&
          x >= b.x &&
          x < b.x + b.width &&
          y >= b.y &&
          y < b.y + b.height,
      );
      if (key < 1 || slots.bounds[key].scroll) return false;
      const box = slots.bounds[key];
      fingers.set(id, { box, key });
      if (!box.open) slots.queue.push(key);
    }
    const gesture = fingers.get(id);
    if (!gesture) return false;
    if (type === 'touchend' || type === 'touchcancel') {
      fingers.delete(id);
      const { box, key } = gesture;
      const row = Math.floor((y - box.y) / box.row);
      if (
        type === 'touchend' &&
        !gesture.cancelled &&
        (box.open || row > 0) &&
        row >= 0 &&
        Math.abs(x - box.x - box.width / 2) <= box.width
      )
        slots.queue.push((row + 1) * 10 + key);
    }
    return true;
  }
  for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
    window.addEventListener(
      type,
      (e) => {
        if (e.target !== canvas) return;
        const rect = canvas.getBoundingClientRect();
        const rest = Array.from(e.changedTouches).filter(
          (t) => !handle(type, t, rect),
        );
        if (rest.length === e.changedTouches.length) return;
        e.stopImmediatePropagation();
        e.preventDefault();
        // A single platform event can release both thumbs together.
        if (rest.length)
          canvas.dispatchEvent(
            new TouchEvent(type, {
              changedTouches: rest,
              bubbles: true,
              cancelable: true,
            }),
          );
      },
      { capture: true, passive: false },
    );
  }
})();
