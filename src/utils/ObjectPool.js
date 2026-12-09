/**
 * OBJECT POOL — zero-allocation acquire/release with a hard cap.
 *
 * Usage:
 *   const pool = new ObjectPool({
 *     size: 24,
 *     create: () => new Projectile(scene),
 *     reset: (p) => p.reset(),
 *   });
 *   const p = pool.acquire(); ... ; pool.release(p);
 *
 * The pool never allocates during gameplay once saturated: acquire() returns
 * null and callers fall back to recycling the oldest active item through
 * `acquireOrRecycle()`, which keeps bullet spam bounded and GC-friendly.
 */
export class ObjectPool {
  constructor({ size = 16, create, reset, onDestroy }) {
    this.capacity = size;
    this.create = create;
    this.reset = reset;
    this.onDestroy = onDestroy;
    this._free = [];
    this._active = new Set();
    this._created = 0;
    /** @type {boolean} */
    this.destroyed = false;
  }

  get activeCount() {
    return this._active.size;
  }

  get freeCount() {
    return this._free.length;
  }

  acquire() {
    if (this.destroyed) return null;
    let item = this._free.pop();
    if (!item) {
      if (this._created >= this.capacity) return null;
      item = this.create();
      this._created += 1;
    }
    this._active.add(item);
    if (this.reset) this.reset(item);
    return item;
  }

  /** Recycle the oldest active item when the pool is saturated. */
  acquireOrRecycle() {
    const item = this.acquire();
    if (item) return item;
    const oldest = this._active.values().next().value;
    if (!oldest) return null;
    this.release(oldest);
    const again = this.acquire();
    if (again && this.reset) this.reset(again);
    return again;
  }

  release(item) {
    if (!item || !this._active.has(item)) return;
    this._active.delete(item);
    this._free.push(item);
  }

  forEachActive(fn) {
    for (const item of this._active) fn(item);
  }

  /** Snapshot so callers can release while iterating. */
  toArray() {
    return [...this._active];
  }

  releaseAll() {
    for (const item of this._active) {
      this._free.push(item);
    }
    this._active.clear();
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.onDestroy) {
      for (const item of this._active) this.onDestroy(item);
      for (const item of this._free) this.onDestroy(item);
    }
    this._active.clear();
    this._free.length = 0;
    this._created = 0;
  }
}
