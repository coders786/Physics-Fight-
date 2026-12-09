import Phaser from 'phaser';
import { getBindings, CAPTURE_CODES, codeToKeyCode } from '../config/controlsConfig.js';

/**
 * INPUT MANAGER — dual-player simultaneous keyboard polling.
 *
 * Reads physical `event.code` values through Phaser's KeyboardPlugin. Both
 * player states are polled independently every fixed physics tick, so neither
 * player can lock the other out and key ghosting is limited to the hardware.
 *
 * Also exposes:
 *   - jump buffering/coyote bookkeeping helpers (Fighter owns the state, the
 *     manager only tracks press edges so frame-skipping never drops a jump)
 *   - preventDefault captures for Arrow/Space/Enter/page-scrolling
 *   - `keyDown` / `keyUp` subscriptions used by ControlsScene rebinding
 *
 * In Phaser 4 `scene.input.keyboard` is nullable in typings. Every access is
 * guarded so headless/touch-only contexts degrade to a no-op instead of a crash.
 */
export class InputManager {
  constructor(scene) {
    this.scene = scene;
    this.keyboard = scene.input?.keyboard ?? null;
    this.bindings = getBindings();
    this.enabled = true;
    /** @type {Record<number, {code:Map<string, {key:object, down:boolean, pressed:boolean, released:boolean}>}>} */
    this._registry = { 1: new Map(), 2: new Map() };
    this._captured = false;
    this._suspendDepth = 0;
    this._liveCodes = new Set();
    this._listeners = new Set();
    this._keyDownHandlers = new Set();
    this._lastTick = 0;
  }

  init() {
    this.bindings = getBindings();
    this._installCaptures();
    this._installRebindListeners();
    // Build the Key objects for every binding up front. Without this the
    // registry stays empty and both players appear frozen.
    this._normalizeBindings();
    return this;
  }

  /** Ensure the browser never scrolls / activates focused UI from gameplay keys. */
  _installCaptures() {
    if (!this.keyboard || this._captured) return;
    const codes = CAPTURE_CODES.map(codeToKeyCode).filter((v) => v != null);
    this.keyboard.addCapture([...new Set(codes)]);
    this._captured = true;
  }

  /**
   * Physical key bindings are stored per
   * player/action so polling is a single Set lookup per action each tick.
   */
  _normalizeBindings() {
    this.bindings = getBindings();
    for (const playerId of [1, 2]) {
      const map = this._registry[playerId];
      map.clear();
      for (const [action, code] of Object.entries(this.bindings[playerId])) {
        if (!code) continue;
        const keyCode = codeToKeyCode(code);
        if (keyCode == null) {
          console.warn(`[InputManager] Unsupported binding "${code}" for P${playerId}:${action}`);
          continue;
        }
        map.set(action, { code, keyCode, down: false, pressed: false, released: false });
      }
    }
  }

  /**
   * Physical keyboard tracking.
   *
   * Phaser 4's KeyboardPlugin only routes keys that were registered on the
   * *currently active* scene, which makes dual-player input fragile across
   * scene transitions. We therefore track raw `event.code` values ourselves
   * (the spec's anti-ghosting requirement) and keep Phaser purely for the
   * rebinding UI. This also guarantees Left/Right Shift stay unambiguous.
   */
  _installRebindListeners() {
    this._onAnyKeyDown = (event) => {
      // Ignore synthetic/repeat edges for the live set but keep repeat flags.
      this._liveCodes.add(event.code);
      if (event.repeat) return;
      for (const fn of this._keyDownHandlers) fn(event.code, event);
    };
    this._onAnyKeyUp = (event) => {
      this._liveCodes.delete(event.code);
    };
    this._onBlur = () => this._liveCodes.clear();
    window.addEventListener('keydown', this._onAnyKeyDown, { capture: true, passive: false });
    window.addEventListener('keyup', this._onAnyKeyUp, { capture: true, passive: true });
    window.addEventListener('blur', this._onBlur);
  }

  /** Subscribe to raw key-down codes (ControlsScene rebinding). */
  onRawKeyDown(fn) {
    this._keyDownHandlers.add(fn);
    return () => this._keyDownHandlers.delete(fn);
  }

  /** Subscribe to a rebinding change so widget keycaps can refresh. */
  onBindingsChanged(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  refreshBindings() {
    this._installCaptures();
    this._normalizeBindings();
    for (const fn of this._listeners) fn(this.bindings);
  }

  /** Suspend input (round intro lock, pause, results). */
  setSuspended(suspended) {
    if (suspended) {
      this._suspendDepth += 1;
      this.enabled = false;
      this.clearAllDown();
    } else {
      this._suspendDepth = Math.max(0, this._suspendDepth - 1);
      if (this._suspendDepth === 0) this.enabled = true;
    }
  }

  clearAllDown() {
    this._liveCodes.clear();
    for (const playerId of [1, 2]) {
      for (const state of this._registry[playerId].values()) {
        state.down = false;
        state.pressed = false;
        state.released = false;
      }
    }
  }

  /** Returns the physical code bound to a player action. */
  keyFor(playerId, action) {
    return this._registry[playerId]?.get(action)?.code ?? null;
  }

  isDown(playerId, action) {
    if (!this.enabled) return false;
    const state = this._registry[playerId]?.get(action);
    return !!state && this._liveCodes.has(state.code);
  }

  /** True only on the first poll after a keydown (edge trigger). */
  justPressed(playerId, action) {
    if (!this.enabled) return false;
    return !!this._registry[playerId]?.get(action)?.pressed;
  }

  /**
   * Recompute edge state from the physical key set. Called once per rendered
   * frame from ArenaScene.update(), before the fixed ticks run.
   */
  poll() {
    for (const playerId of [1, 2]) {
      for (const state of this._registry[playerId].values()) {
        const down = this._liveCodes.has(state.code);
        state.pressed = down && !state.down;
        state.released = !down && state.down;
        state.down = down;
      }
    }
  }

  /**
   * Snapshot of one player's intent for the current fixed tick. Fighter.js
   * consumes this to decide acceleration/jump/dash/fire.
   */
  getIntent(playerId) {
    /**
     * DEV-ONLY deterministic override (spec 1.10 / physics lab).
     *
     * The acceptance harness runs headless at ~6 rAF/s, where wall-clock key
     * timing cannot produce a repeatable 60 Hz input. Tests set an intent and
     * step the simulation directly; this returns it verbatim. Never populated
     * outside `import.meta.env.DEV`.
     */
    const override = import.meta.env.DEV ? this._devIntents?.[playerId] : null;
    if (override) return { ...override };

    if (!this.enabled) {
      return {
        moveX: 0,
        moveY: 0,
        aimDown: false,
        jumpHeld: false,
        jumpPressed: false,
        dashPressed: false,
        fireHeld: false,
        firePressed: false,
      };
    }
    const map = this._registry[playerId];
    if (!map) {
      return {
        moveX: 0,
        moveY: 0,
        aimDown: false,
        jumpHeld: false,
        jumpPressed: false,
        dashPressed: false,
        fireHeld: false,
        firePressed: false,
      };
    }
    // NOTE: Key.isDown alone is insufficient for some bindings (left/right
    // modifiers share a keyCode), so the manager also verifies the live DOM
    // code captured on keydown. `state.down` is recomputed in poll().
    const held = (action) => {
      const state = map.get(action);
      return !!state && this._liveCodes.has(state.code);
    };
    const edge = (action) => !!map.get(action)?.pressed;
    const left = held('left');
    const right = held('right');
    const up = held('jump');
    const down = held('aimDown');
    return {
      moveX: (right ? 1 : 0) - (left ? 1 : 0),
      // Vertical axis drives 8-way dash aiming (spec 2.7).
      moveY: (down ? 1 : 0) - (up ? 1 : 0),
      aimDown: held('aimDown'),
      jumpHeld: held('jump'),
      jumpPressed: edge('jump'),
      dashPressed: edge('dash'),
      fireHeld: held('fire'),
      firePressed: edge('fire'),
    };
  }

  /** Menu/Results helper: is a specific action pressed on either player? */
  anyPressed(action) {
    return this.justPressed(1, action) || this.justPressed(2, action);
  }

  /**
   * DEV ONLY: force a player's intent until cleared.
   * Used by the physics lab and the acceptance harness.
   * @param {number} playerId
   * @param {object|null} intent  null clears
   */
  setDevIntent(playerId, intent) {
    if (!import.meta.env.DEV) return;
    if (!this._devIntents) this._devIntents = {};
    if (intent === null) delete this._devIntents[playerId];
    else this._devIntents[playerId] = intent;
  }

  reset() {
    this.clearAllDown();
    this._suspendDepth = 0;
    this.enabled = true;
    this._devIntents = {};
  }

  destroy() {
    if (this._onAnyKeyDown) {
      window.removeEventListener('keydown', this._onAnyKeyDown, { capture: true });
      this._onAnyKeyDown = null;
    }
    if (this._onAnyKeyUp) {
      window.removeEventListener('keyup', this._onAnyKeyUp, { capture: true });
      this._onAnyKeyUp = null;
    }
    if (this._onBlur) {
      window.removeEventListener('blur', this._onBlur);
      this._onBlur = null;
    }
    this._keyDownHandlers.clear();
    this._listeners.clear();
    this._registry[1].clear();
    this._registry[2].clear();
    this.keyboard = null;
  }
}
