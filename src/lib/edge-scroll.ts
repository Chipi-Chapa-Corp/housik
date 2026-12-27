/** How close to the top or bottom of the window the pointer has to be. */
export const EDGE = 56;
/** Passing the edge on the way somewhere else isn't holding it there. */
const HOLD = 180;
/** Pixels a second, the same all the way. */
const SPEED = 260;
/** A hand holding still moves this much. */
const JITTER = 6;

/**
 * Scrolls the page slowly while something is dragged to the edge of the window and held there.
 * `left` says how much is still hidden above (-1) or below (1), so the page stops once it's all
 * in view.
 */
export function edgeScroll(options: { left: (side: -1 | 1) => number; onScroll: () => void }): {
  start: (y: number) => void;
  move: (y: number) => void;
  stop: () => void;
} {
  let frame = 0;
  let side: -1 | 0 | 1 = 0;
  let toward = false;
  let farthest = 0;
  let since = 0;
  let last = 0;
  let rest = 0;

  const sideAt = (y: number) => (y < EDGE ? -1 : y > innerHeight - EDGE ? 1 : 0);

  function tick(now: number) {
    frame = requestAnimationFrame(tick);
    // A slow frame doesn't make the page jump.
    const passed = Math.min(now - last, 40);
    last = now;
    if (!side || !toward || now - since < HOLD) return;
    const hidden = options.left(side);
    if (hidden <= 0) return;
    rest += Math.min((SPEED * passed) / 1000, hidden);
    const by = Math.floor(rest);
    if (!by) return;
    rest -= by;
    scrollBy({ top: side * by, behavior: 'instant' });
    options.onScroll();
  }

  return {
    start(y) {
      // What is picked up at the edge doesn't scroll until it's moved further that way.
      side = sideAt(y);
      toward = false;
      farthest = y;
      rest = 0;
      last = performance.now();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(tick);
    },
    move(y) {
      const now = sideAt(y);
      if (now !== side) {
        side = now;
        toward = now !== 0;
        farthest = y;
        since = performance.now();
      } else if (side && (y - farthest) * side > (toward ? 0 : JITTER)) {
        if (!toward) since = performance.now();
        toward = true;
        farthest = y;
      } else if (side && (farthest - y) * side > JITTER) {
        toward = false;
        farthest = y;
      }
    },
    stop() {
      cancelAnimationFrame(frame);
      side = 0;
    }
  };
}
