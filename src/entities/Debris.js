import { PhysicalObject } from './PhysicalObject.js';
import { COLLISION, COLLISION_MASKS } from '../config/physicsConfig.js';
import { DEPTH } from '../config/theme.js';

/**
 * DEBRIS — a small physical shard thrown when a block breaks.
 *
 * Distinct from EffectsManager's particle puff: particles are pure decoration,
 * while these are real Matter bodies that bounce off terrain, can be kicked by
 * fighters, and clean themselves up. They are pooled by the owning system
 * because a wooden crate spawns 6-10 of them and rounds can end quickly.
 *
 * Lifecycle: `reset(spec)` borrows a body from the pool, `update(dt)` ages it,
 * `deactivate()` returns it. Debris never participates in damage.
 */
export class Debris extends PhysicalObject {
  constructor(scene, deps) {
    super(scene, deps, 'debris');
    this.sprite = null;
    this.texture = 'debris_wood';
    this.ageMs = 0;
    this.lifeMs = 2600;
    this.size = 9;
    this.spin = 0;
  }

  create() {
    this.sprite = this.scene.add
      .image(0, 0, 'debris_wood')
      .setDepth(DEPTH.DYNAMIC_OBJ + 1)
      .setVisible(false);
    return this;
  }

  /**
   * @param {object} spec
   * @param {number} spec.x
   * @param {number} spec.y
   * @param {number} [spec.vx] initial horizontal velocity
   * @param {number} [spec.vy] initial vertical velocity
   * @param {string} [spec.texture]
   * @param {number} [spec.size]
   * @param {number} [spec.lifeMs]
   */
  reset(spec = {}) {
    this.texture = spec.texture ?? 'debris_wood';
    this.size = spec.size ?? 9;
    this.lifeMs = spec.lifeMs ?? 2600;
    this.ageMs = 0;

    const x = spec.x ?? 0;
    const y = spec.y ?? 0;

    if (!this.body) {
      // Rectangle rather than circle: shards settle instead of rolling forever.
      const body = this.scene.matter.add.rectangle(x, y, this.size, this.size, {
        friction: 0.55,
        frictionStatic: 0.7,
        frictionAir: 0.022,
        restitution: 0.28,
        density: 0.0012,
        label: 'debris',
        collisionFilter: {
          category: COLLISION.DEBRIS,
          mask: COLLISION_MASKS.DEBRIS,
          group: 0,
        },
      });
      this._registerBody(body, { kind: 'debris' });
    } else {
      this.scene.matter.body.setPosition(this.body, { x, y });
      this.scene.matter.body.setAngle(this.body, 0);
    }

    this.scene.matter.body.setVelocity(this.body, {
      x: spec.vx ?? (Math.random() - 0.5) * 6,
      y: spec.vy ?? -(2 + Math.random() * 5),
    });
    this.spin = (Math.random() - 0.5) * 0.35;

    this.active = true;
    this.sprite
      .setTexture(this.texture)
      .setPosition(x, y)
      .setDisplaySize(this.size, this.size)
      .setVisible(true)
      .setAlpha(1)
      .setRotation(0);
    return this;
  }

  update(dt) {
    if (!this.active || !this.body || !this.sprite) return;
    this.ageMs += dt;

    this.sprite.setPosition(this.body.position.x, this.body.position.y);
    this.sprite.setRotation(this.body.angle);

    // Fade out over the last 600ms so shards never pop out of existence.
    const remaining = this.lifeMs - this.ageMs;
    if (remaining < 600) {
      this.sprite.setAlpha(Math.max(0, remaining / 600));
    }
    if (remaining <= 0) this.deactivate();
  }

  /** Return to the pool. Does not destroy the sprite. */
  deactivate() {
    if (!this.active) return;
    this.active = false;
    this.sprite?.setVisible(false);
    this._destroyBody();
  }

  destroy() {
    this.active = false;
    this.sprite?.destroy();
    this.sprite = null;
    super.destroy();
  }
}
