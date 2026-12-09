/**
 * Seedable PRNG + shuffled bag helpers.
 * Deterministic by default so arena rotation is testable, but `random()` may be
 * seeded from Date.now() when variation is wanted.
 */

/** Mulberry32 — small, fast, good distribution for game use. */
export function createRng(seed = 0x2468ace) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const random = (rng, min = 0, max = 1) => min + rng() * (max - min);

export const randomInt = (rng, min, max) => Math.floor(min + rng() * (max - min + 1));

export const pick = (rng, list) => list[Math.floor(rng() * list.length)];

/** Fisher-Yates, in place. */
export function shuffle(rng, list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export function shuffled(rng, list) {
  return shuffle(rng, [...list]);
}

/** Weighted pick where entries are { weight } objects. */
export function weightedPick(rng, list, weightFn = (item) => item.weight ?? 1) {
  const total = list.reduce((acc, item) => acc + weightFn(item), 0);
  if (total <= 0) return list[0];
  let roll = rng() * total;
  for (const item of list) {
    roll -= weightFn(item);
    if (roll <= 0) return item;
  }
  return list[list.length - 1];
}

/**
 * Non-repeating bag: yields each entry once per cycle, and never repeats the
 * last entry of the previous cycle back-to-back across refills.
 */
export class ShuffleBag {
  constructor(list, { seed = Date.now(), rng = createRng(seed), repeatGuard = true } = {}) {
    this.source = [...list];
    this.rng = rng;
    this.repeatGuard = repeatGuard;
    this.bag = [];
    this.last = null;
  }

  next() {
    if (this.source.length === 0) return null;
    if (this.bag.length === 0) {
      this.bag = shuffled(this.rng, this.source);
      if (this.repeatGuard && this.bag.length > 1 && this.bag[0] === this.last) {
        const swapWith = 1 + Math.floor(this.rng() * (this.bag.length - 1));
        [this.bag[0], this.bag[swapWith]] = [this.bag[swapWith], this.bag[0]];
      }
    }
    const item = this.bag.shift();
    this.last = item;
    return item;
  }

  reset() {
    this.bag = [];
    this.last = null;
  }
}

/** Stable hash for strings — used to key generated textures. */
export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
