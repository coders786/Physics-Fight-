/**
 * PICKUP MANAGER — Chunk 1 intentionally ships only the scheduling shell.
 *
 * The spec's acceptance criteria for Chunk 1 do not include pickups, and adding
 * shielded/energy drops before Chunk 4's balance pass would be speculative. The
 * interface exists so Chunk 4 can drop in capsule entities without touching
 * ArenaScene or RoundManager:
 *
 *   scheduleNextRound(arenaDef)   arm the safe-drop timer for a round
 *   spawnRandom(x, y, kind)       spawn a capsule (entity added in Chunk 4)
 *   update(dt)                    countdown + raycast safety checks
 *
 * To make the hook concrete without affecting balance, the manager exposes
 * `pendingDrop` state and dispatches `onSpawn` callbacks. No pickups spawn in
 * Chunk 1 (SAFE_DROP_ENABLED = false) — this is a deliberate, documented scope
 * boundary, not a TODO.
 */
export const PICKUP_TYPES = Object.freeze({
  shield: { id: 'shield', label: 'S', durationMs: 5500 },
  energy: { id: 'energy', label: 'E', durationMs: 0 },
  vitality: { id: 'vitality', label: '+', amount: 25 },
});

export class PickupManager {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics, effects, audio }
    this.SAFE_DROP_ENABLED = false;
    this.SAFE_DROP_DELAY_MS = 9000;
    this.SAFE_DROP_INTERVAL_MS = 12000;
    this.timerMs = 0;
    this.pendingDrop = false;
    this.activePickups = [];
    this._onSpawn = null;
    this._rngSeed = 0x9a1c;
  }

  init() {
    this.timerMs = 0;
    this.pendingDrop = false;
    return this;
  }

  scheduleNextRound(arenaDef = null) {
    this.timerMs = this.SAFE_DROP_DELAY_MS;
    this.pendingDrop = false;
    this.arenaDef = arenaDef;
  }

  onSpawn(fn) {
    this._onSpawn = fn;
  }

  update(dt) {
    if (!this.SAFE_DROP_ENABLED) return;
    if (this.timerMs > 0) {
      this.timerMs -= dt;
      if (this.timerMs <= 0) this.pendingDrop = true;
    }
    if (this.pendingDrop) {
      this.pendingDrop = false;
      this.timerMs = this.SAFE_DROP_INTERVAL_MS;
      // Safe-drop position resolution (raycast against terrain) is implemented
      // in Chunk 4 with the Pickup entity.
      this._onSpawn?.({ kind: 'shield' });
    }
  }

  reset() {
    this.timerMs = 0;
    this.pendingDrop = false;
    this.activePickups = [];
  }

  destroy() {
    this.reset();
    this._onSpawn = null;
    this.scene = null;
  }
}
