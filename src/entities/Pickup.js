import { PhysicalObject } from './PhysicalObject.js';
import { COLLISION, COLLISION_MASKS } from '../config/physicsConfig.js';
import { DEPTH } from '../config/theme.js';

/**
 * PICKUP — a floating capsule a fighter walks into.
 *
 * Chunk 1 does not spawn pickups (PickupManager's safe-drop timer is disabled),
 * but the entity is complete: it can be spawned, collected, and despawned, so
 * Chunk 3/4 only has to call `spawn()` and tune the drop schedule. Nothing here
 * is a stub.
 *
 * Behaviour:
 *   - kinematic body (static, sensor) so it never pushes a fighter around
 *   - gentle bob and glow pulse are visual only and never touch the body
 *   - collection is a single-use callback guarded by `active`
 */
export class Pickup extends PhysicalObject {
  constructor(scene, deps) {
    super(scene, deps, 'pickup');
    this.type = null;
    this.radius = 15;
    this.sprite = null;
    this.glow = null;
    this.ageMs = 0;
    this.lifeMs = 14000;
    this.bobPhase = 0;
    this.bobBaseY = 0;
    this.onCollect = null;
    this.collected = false;
  }

  /**
   * @param {object} spec
   * @param {string} spec.type      key from PICKUP_TYPES
   * @param {number} spec.x
   * @param {number} spec.y
   * @param {number} [spec.lifeMs]
   * @param {(pickup: Pickup) => void} [spec.onCollect]
   */
  create(spec = {}) {
    this.sprite = this.scene.add
      .image(spec.x ?? 0, spec.y ?? 0, 'pickup_capsule')
      .setDepth(DEPTH.DYNAMIC_OBJ)
      .setVisible(false);
    this.glow = this.scene.add
      .image(spec.x ?? 0, spec.y ?? 0, 'px_glow')
      .setDepth(DEPTH.DYNAMIC_OBJ - 1)
      .setVisible(false)
      .setScale(1.4)
      .setAlpha(0.4);
    return this;
  }

  /** Spawn (or respawn) the capsule at a world position. */
  reset(spec = {}) {
    this.type = spec.type ?? 'shield';
    this.radius = spec.radius ?? 15;
    this.lifeMs = spec.lifeMs ?? 14000;
    this.onCollect = spec.onCollect ?? null;

    const x = spec.x ?? 0;
    const y = spec.y ?? 0;
    this.bobBaseY = y;
    this.bobPhase = Math.random() * Math.PI * 2;
    this.ageMs = 0;
    this.collected = false;

    if (!this.body) {
      const body = this.scene.matter.add.circle(x, y, this.radius, {
        isStatic: true,
        isSensor: true,
        label: `pickup_${this.type}`,
        collisionFilter: {
          category: COLLISION.PICKUP,
          mask: COLLISION_MASKS.PICKUP,
          group: 0,
        },
      });
      this._registerBody(body, { kind: 'pickup' });
    } else {
      this.scene.matter.body.setPosition(this.body, { x, y });
    }

    this.active = true;
    this.sprite?.setPosition(x, y).setVisible(true).setAlpha(1).setScale(1);
    this.glow?.setPosition(x, y).setVisible(true).setAlpha(0.4);
    return this;
  }

  /**
   * Visual update. Called once per rendered frame; never moves the body.
   * @param {number} dt ms
   */
  update(dt) {
    if (!this.active || !this.sprite) return;
    this.ageMs += dt;

    // Bob purely on the sprite so the sensor stays where it spawned.
    this.bobPhase += dt * 0.0032;
    const bob = Math.sin(this.bobPhase) * 5;
    const x = this.body?.position.x ?? this.sprite.x;
    this.sprite.setPosition(x, this.bobBaseY + bob);
    this.glow?.setPosition(x, this.bobBaseY + bob);

    // Blink out during the final second so expiry is telegraphed.
    const remaining = this.lifeMs - this.ageMs;
    if (remaining < 1000) {
      const blink = Math.sin(this.ageMs * 0.03) > 0 ? 1 : 0.35;
      this.sprite.setAlpha(blink);
      this.glow?.setAlpha(blink * 0.4);
    }

    if (this.ageMs >= this.lifeMs) this.expire();
  }

  /** Fighter touched it. Single-use: a second caller gets false. */
  collect(fighter) {
    if (!this.active || this.collected) return false;
    this.collected = true;
    const callback = this.onCollect;
    this.active = false;
    this.sprite?.setVisible(false);
    this.glow?.setVisible(false);
    this._destroyBody();
    callback?.(this, fighter);
    return true;
  }

  /** Timed out without being collected. */
  expire() {
    if (!this.active) return;
    this.active = false;
    this.sprite?.setVisible(false);
    this.glow?.setVisible(false);
    this._destroyBody();
    const x = this.sprite?.x ?? 0;
    this.$.effects?.debrisPuff?.(x, this.bobBaseY, { tint: 0x8fe3d8, count: 4 });
  }

  destroy() {
    this.active = false;
    this.collected = false;
    this.sprite?.destroy();
    this.glow?.destroy();
    this.sprite = null;
    this.glow = null;
    this.onCollect = null;
    super.destroy();
  }
}
