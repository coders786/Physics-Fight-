import { COLLISION, COLLISION_MASKS } from '../config/physicsConfig.js';

/**
 * PHYSICAL OBJECT — shared base for every Matter-backed thing in the world.
 *
 * Fighter, DestructibleBlock, Projectile, Pickup and Debris all own a Matter
 * body and go through the same lifecycle: create -> (activate/deactivate)* ->
 * destroy. Duplicating that bookkeeping in five places is how bodies leak across
 * rounds, so the parts that are easy to get wrong live here once:
 *
 *   - registering/unregistering with PhysicsManager (so `assertClean()` is
 *     meaningful)
 *   - tagging the body with `ffKind` so collision code can identify it without
 *     a reverse lookup
 *   - removing the body from the Matter world defensively: `matter.world` is
 *     null once the scene has shut down, and teardown must never throw
 *
 * Subclasses must implement `create()`, `reset(state)` and `destroy()`, and are
 * expected to call `super.destroy()`.
 */
export class PhysicalObject {
  /**
   * @param {Phaser.Scene} scene
   * @param {object} deps  { physics, effects?, audio? }
   * @param {string} kind  body tag: 'fighter' | 'block' | 'projectile' | 'prop' | 'pickup' | 'debris'
   */
  constructor(scene, deps, kind) {
    this.scene = scene;
    this.$ = deps;
    this.kind = kind;

    /** @type {any|null} Matter body */
    this.body = null;
    /** Category used for collision filtering. */
    this.category = COLLISION[kind?.toUpperCase?.()] ?? COLLISION.PROP;
    this.active = false;
  }

  /**
   * Create the Matter body and register it. Subclasses build the body then call
   * this to perform the shared hookup.
   */
  _registerBody(body, meta = {}) {
    if (!body) return null;
    this.body = body;
    body.ffKind = this.kind;
    body.ffOwner = meta.ownerId ?? body.ffOwner ?? 0;
    this.$.physics?.addBody?.(body, { kind: meta.kind ?? this.kind });
    return body;
  }

  /** Default filter for this object's category. */
  defaultFilter() {
    return {
      category: this.category,
      mask: COLLISION_MASKS[this.kind?.toUpperCase?.()] ?? 0xffff,
      group: 0,
    };
  }

  /** Remove the body from Matter and from PhysicsManager's registry. */
  _destroyBody() {
    if (!this.body) return;
    const body = this.body;
    this.body = null;
    this.$.physics?.removeBody?.(body);
    // The world is null when the scene has already shut down; never throw.
    try {
      this.scene?.matter?.world?.remove?.(body);
    } catch {
      /* already gone */
    }
  }

  /** Where the object currently is, in world px. Null once destroyed. */
  get position() {
    return this.body ? { x: this.body.position.x, y: this.body.position.y } : null;
  }

  get x() {
    return this.body?.position.x ?? 0;
  }

  get y() {
    return this.body?.position.y ?? 0;
  }

  /* eslint-disable no-unused-vars */
  /** Build bodies/sprites. Override. */
  create(...args) {
    throw new Error(`${this.constructor.name} must implement create()`);
  }

  /** Return to a reusable state. Override. */
  reset(...args) {
    throw new Error(`${this.constructor.name} must implement reset()`);
  }
  /* eslint-enable no-unused-vars */

  /** Release everything. Subclasses must call super.destroy(). */
  destroy() {
    this._destroyBody();
    this.scene = null;
    this.$ = null;
    this.active = false;
  }
}

export default PhysicalObject;
