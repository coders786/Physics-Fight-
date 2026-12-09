import { WORLD } from '../config/theme.js';

/** Core scalar helpers. Pure functions only — safe to import anywhere. */

export const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);

export const clamp01 = (v) => clamp(v, 0, 1);

export const lerp = (a, b, t) => a + (b - a) * t;

/** Frame-rate independent damp (exponential approach). */
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));

export const invLerp = (a, b, v) => (b === a ? 0 : clamp01((v - a) / (b - a)));

export const mapRange = (v, inA, inB, outA, outB) => lerp(outA, outB, invLerp(inA, inB, v));

export const sign = (v) => (v < 0 ? -1 : v > 0 ? 1 : 0);

export const approach = (current, target, maxDelta) => {
  if (current < target) return Math.min(current + maxDelta, target);
  return Math.max(current - maxDelta, target);
};

export const TAU = Math.PI * 2;

export const degToRad = (deg) => (deg * Math.PI) / 180;
export const radToDeg = (rad) => (rad * 180) / Math.PI;

export const wrapAngle = (rad) => {
  let a = rad % TAU;
  if (a > Math.PI) a -= TAU;
  if (a < -Math.PI) a += TAU;
  return a;
};

export const angleBetween = (x1, y1, x2, y2) => Math.atan2(y2 - y1, x2 - x1);

export const distance = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);

export const distanceSq = (x1, y1, x2, y2) => {
  const dx = x2 - x1;
  const dy = y2 - y1;
  return dx * dx + dy * dy;
};

export const normalize = (x, y) => {
  const len = Math.hypot(x, y);
  if (len < 1e-6) return { x: 0, y: 0, len: 0 };
  return { x: x / len, y: y / len, len };
};

/* ------------------------------------------------------------------ */
/* 22-column grid conversion                                          */
/* ------------------------------------------------------------------ */

/** Top-left corner of a grid cell in world pixels. */
export const gridToWorld = (col, row) => ({
  x: WORLD.ORIGIN_X + col * WORLD.TILE_SIZE,
  y: WORLD.ORIGIN_Y + row * WORLD.TILE_SIZE,
});

/** Centre of a grid cell, offset by half a tile. */
export const gridToWorldCenter = (col, row) => ({
  x: WORLD.ORIGIN_X + col * WORLD.TILE_SIZE + WORLD.TILE_SIZE / 2,
  y: WORLD.ORIGIN_Y + row * WORLD.TILE_SIZE + WORLD.TILE_SIZE / 2,
});

/** Centre of a w x h (in tiles) rectangle anchored at col/row. */
export const gridRectToWorldCenter = (col, row, wTiles = 1, hTiles = 1) => ({
  x: WORLD.ORIGIN_X + (col + wTiles / 2) * WORLD.TILE_SIZE,
  y: WORLD.ORIGIN_Y + (row + hTiles / 2) * WORLD.TILE_SIZE,
});

export const worldToGrid = (x, y) => ({
  col: (x - WORLD.ORIGIN_X) / WORLD.TILE_SIZE,
  row: (y - WORLD.ORIGIN_Y) / WORLD.TILE_SIZE,
});

export const gridSnap = (value, size = WORLD.TILE_SIZE) => Math.round(value / size) * size;

/* ------------------------------------------------------------------ */
/* Easing curves used by tweens/UI (kept here so scenes stay terse)   */
/* ------------------------------------------------------------------ */

export const Easings = Object.freeze({
  linear: (t) => t,
  cubicOut: (t) => 1 - Math.pow(1 - t, 3),
  cubicIn: (t) => t * t * t,
  cubicInOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  quadOut: (t) => 1 - (1 - t) * (1 - t),
  quadIn: (t) => t * t,
  expoOut: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  backOut: (t) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  },
  /** Short punchy snap — used for banners and HUD pulses. */
  punchOut: (t) => {
    const c = 2.2;
    return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
  },
});

/** Convert a ms value into Phaser tween duration with a safety floor. */
export const ms = (value) => Math.max(0, Number(value) || 0);
