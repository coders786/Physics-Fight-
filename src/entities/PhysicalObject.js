import { COLLISION, COLLISION_MASKS, getObjectPreset } from '../config/physicsConfig.js';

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
/**
 * Body tag -> collision category. Props are HEAVY in the spec's table; the
 * 'prop' tag is kept because arena and projectile code already emits it.
 */
const CATEGORY_FOR_KIND = Object.freeze({
  fighter: COLLISION.FIGHTER,
  block: COLLISION.BLOCK,
  projectile: COLLISION.PROJECTILE,
  prop: COLLISION.HEAVY,
  heavy: COLLISION.HEAVY,
  pickup: COLLISION.PICKUP,
  debris: COLLISION.DEBRIS,
  lattice: COLLISION.LATTICE,
  cage: COLLISION.CAGE,
});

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
    /** Category used for collision filtering. `prop` maps onto HEAVY. */
    this.category = CATEGORY_FOR_KIND[kind] ?? COLLISION.HEAVY;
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
    /**
     * Material tag drives the fighter's foot-sensor read (spec 2.4) and the
     * debris tint. Static terrain is tagged by the arena builder; props tag
     * themselves from their preset.
     */
    if (meta.material) body.ffMaterial = meta.material;
    if (meta.preset) {
      body.ffPreset = meta.preset;
      body.ffMass = getObjectPreset(meta.preset).mass;
    }
    this.$.physics?.addBody?.(body, { kind: meta.kind ?? this.kind });
    return body;
  }

  /**
   * Apply an explicit preset mass (spec 2.9).
   *
   * Called after the Matter shape exists. Mass is set, never computed, so a
   * 30 px boulder still outweighs a 58 px crate. `Matter.Body.setMass` rescales
   * the inertia tensor to match.
   */
  _applyPresetMass(body, presetName) {
    const preset = getObjectPreset(presetName);
    const MatterBody = this.scene?.matter?.body;
    if (MatterBody?.setMass) MatterBody.setMass(body, preset.mass);
    else body.mass = preset.mass;
    body.ffMass = preset.mass;
    return preset;
  }

  /** Default filter for this object's category. */
  defaultFilter() {
    const maskKey = this.kind === 'prop' ? 'HEAVY' : this.kind?.toUpperCase?.();
    return {
      category: this.category,
      mask: COLLISION_MASKS[maskKey] ?? 0xffff,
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
