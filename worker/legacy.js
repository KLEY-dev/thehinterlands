// Cloud-2 base retained only for the existing `main` Durable Object. Never
// change this under saved player edits, chests, beds and claim coordinates.
const AIR = -128;
export const spawn = { x: 352 * 32, y: 353 * 32 };
const pond = (x) => Math.abs((x % 116) - 58) <= 6;
export function surface(x) {
  if (Math.abs((x % 116) - 58) <= 8) return pond(x) ? 348 : 352;
  if (Math.abs(x - 352) < 15) return 352;
  return 352 + Math.round(6 * Math.sin((x - 352) / 14) + 2 * Math.sin(x / 5));
}

// A deterministic mining world; only player changes need disk storage.
export function generated(x, y, fg, top) {
  const depth = top - y;
  if (pond(x) && fg && y >= top && y < 352) return -100;
  if (pond(x) && fg && depth > 0 && depth < 4) return -112;
  if (depth <= 0) {
    return AIR;
  }
  if (!fg) return depth < 4 ? AIR : -127;
  if (depth === 1) return -126;
  if (depth <= 9) return -127;
  if (depth > 16 && Math.sin(x * 0.16) + Math.cos(y * 0.21 + x * 0.07) > 1.62)
    return AIR;
  const vein = Math.imul((x >> 1) + 7919 * (y >> 1), 0x9e3779b1) >>> 0;
  if (vein % 43 === 0)
    return -120 + (vein % Math.min(5, 1 + Math.floor(depth / 28)));
  return -125;
}
