/**
 * EVENT BUS — the single channel for cross-system communication.
 *
 * Chunk 1 of the spec requires every system to publish and subscribe through
 * here rather than reaching into another system's internals. That keeps later
 * chunks additive: a new listener (audio, particles, analytics) can react to
 * `fighter:damaged` without WeaponManager or CombatManager knowing it exists.
 *
 * Design notes:
 *   - Synchronous dispatch. Gameplay events must resolve within the fixed step
 *     that produced them, otherwise damage/elimination ordering becomes
 *     frame-rate dependent.
 *   - Listener exceptions are caught and reported, never propagated. A broken
 *     audio handler must not abort a damage resolution mid-round.
 *   - `off()` for one listener, `offAll(owner)` for teardown. Every system that
 *     subscribes should call `offAll(this)` in its destroy() so a scene change
 *     cannot leak callbacks — this is the leak surface the round-reset contract
 *     in the spec is really about.
 *
 * Canonical events (Part 1.3):
 *   round:intro, round:start, fighter:damaged, fighter:eliminated, round:end,
 *   match:end, arena:loaded, tile:damaged, tile:destroyed, pickup:collected,
 *   weapon:fired
 */
export class EventBus {
  constructor({ debug = false } = {}) {
    /** @type {Map<string, Set<{fn: Function, owner: any}>>} */
    this._listeners = new Map();
    this._debug = debug;
    /** Emit counter per event, useful in the dev overlay. */
    this._counts = new Map();
  }

  /**
   * Subscribe. `owner` is the object that should stop receiving events when it
   * is destroyed; it is what makes offAll(this) work.
   * @returns {() => void} unsubscribe function
   */
  on(event, fn, owner = null) {
    if (typeof fn !== 'function') {
      throw new TypeError(`EventBus.on("${event}") expects a function`);
    }
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    const entry = { fn, owner };
    this._listeners.get(event).add(entry);
    return () => this._listeners.get(event)?.delete(entry);
  }

  /** Subscribe for exactly one emit. */
  once(event, fn, owner = null) {
    const unsubscribe = this.on(
      event,
      (payload) => {
        unsubscribe();
        fn(payload);
      },
      owner,
    );
    return unsubscribe;
  }

  /** Remove a specific listener. */
  off(event, fn) {
    const set = this._listeners.get(event);
    if (!set) return;
    for (const entry of set) {
      if (entry.fn === fn) set.delete(entry);
    }
  }

  /** Remove every listener registered by `owner`. Call this in destroy(). */
  offAll(owner) {
    if (!owner) return;
    for (const set of this._listeners.values()) {
      for (const entry of set) {
        if (entry.owner === owner) set.delete(entry);
      }
    }
  }

  /** Emit synchronously. Returns the number of listeners invoked. */
  emit(event, payload = {}) {
    if (this._debug) this._counts.set(event, (this._counts.get(event) ?? 0) + 1);
    const set = this._listeners.get(event);
    if (!set || set.size === 0) return 0;

    let invoked = 0;
    // Snapshot: a listener may unsubscribe itself or others during dispatch.
    for (const entry of [...set]) {
      try {
        entry.fn(payload);
        invoked += 1;
      } catch (error) {
        console.error(`[EventBus] listener for "${event}" threw:`, error);
      }
    }
    return invoked;
  }

  /** Listener count, for tests and the dev overlay's leak checks. */
  listenerCount(event) {
    return this._listeners.get(event)?.size ?? 0;
  }

  /** Total listeners across every event. */
  totalListeners() {
    let total = 0;
    for (const set of this._listeners.values()) total += set.size;
    return total;
  }

  /** Listener counts per event, for the dev overlay. */
  report() {
    const out = {};
    for (const [event, set] of this._listeners) {
      if (set.size > 0) out[event] = set.size;
    }
    return out;
  }

  /** Wipe everything. Used when a match restarts from scratch. */
  clear() {
    this._listeners.clear();
    this._counts.clear();
  }
}

/**
 * Shared bus for the whole game.
 *
 * A single instance is intentional: the spec asks for "a single event bus", and
 * ArenaScene teardown uses `offAll(owner)` rather than replacing the bus, so
 * menu-level listeners (if any) survive a match.
 */
export const eventBus = new EventBus({ debug: false });

/** Canonical event names. Import these instead of typing string literals. */
export const EVENTS = Object.freeze({
  ROUND_INTRO: 'round:intro',
  ROUND_START: 'round:start',
  FIGHTER_DAMAGED: 'fighter:damaged',
  FIGHTER_ELIMINATED: 'fighter:eliminated',
  ROUND_END: 'round:end',
  MATCH_END: 'match:end',
  ARENA_LOADED: 'arena:loaded',
  TILE_DAMAGED: 'tile:damaged',
  TILE_DESTROYED: 'tile:destroyed',
  PICKUP_COLLECTED: 'pickup:collected',
  WEAPON_FIRED: 'weapon:fired',
});
