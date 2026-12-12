import { DEG } from '../utils/Angles.js';
import { clamp } from '../utils/MathUtils.js';

/**
 * WEAPON ENTITY — the visually attached gun sprite.
 *
 * Not a physics body. It renders at the fighter's hand anchor, follows the aim
 * angle, and receives a small recoil kick. The projectile physics lives in
 * Projectile.js; this class is purely presentation + muzzle anchor math.
 */
export class Weapon {
  constructor(scene, textureKey = 'weapon_handgun') {
    this.scene = scene;
    this.sprite = scene.add.image(0, 0, textureKey);
    this.sprite.setOrigin(0.16, 0.5);
    this.sprite.setDepth(61);
    this.sprite.setVisible(false);

    // Muzzle flash (cheap image, toggled on fire).
    this.flash = scene.add.image(0, 0, 'fx_muzzle');
    this.flash.setOrigin(1, 0.5);
    this.flash.setDepth(72);
    this.flash.setBlendMode('ADD');
    this.flash.setVisible(false);

    this.textureKey = textureKey;
    this.aimAngle = 0;
    this.recoilOffset = 0;
    this.flashTimer = 0;
    this.owner = null;
    this.visible = false;

    // Hand offset along the aim direction (keeps the gun in front of the body).
    this.handDistance = 14;
    this.handDrop = 2;
  }

  init() {
    return this;
  }

  setTexture(key) {
    if (this.textureKey === key) return;
    this.textureKey = key;
    this.sprite.setTexture(key);
  }

  setOwner(owner) {
    this.owner = owner;
    return this;
  }

  setVisible(visible) {
    this.visible = visible;
    this.sprite.setVisible(visible);
    if (!visible) this.flash.setVisible(false);
  }

  /** Marks a shot: recoil kick + flash. */
  fire({ jitterDeg = 0, flashScale = 1, supportX = 0, supportY = 0 }) {
    this.recoilOffset = 5.5;
    this.flashTimer = 52;
    this.flash.setScale(flashScale);
    this.flash.setVisible(true);
    // Support hand / offhand particles can be added in Chunk 3 via supportX/Y.
    void supportX;
    void supportY;
    if (jitterDeg) {
      this.aimKick = (Math.random() - 0.5) * jitterDeg * DEG;
    }
  }

  /**
   * Recompute the anchor from the fighter's pose. `facing` is +1/-1, `angle`
   * is the world aim angle in radians.
   */
  update(dt, { fighter, aimAngle, crouch = 0 }) {
    if (!fighter || !this.visible) {
      this.sprite.setVisible(false);
      this.flash.setVisible(false);
      return;
    }
    // Ease the visual angle so instant 8-way snaps still read smoothly.
    this.aimAngle = aimAngle;

    const cos = Math.cos(this.aimAngle);
    const sin = Math.sin(this.aimAngle);
    const dir = cos >= 0 ? 1 : -1;
    const px = fighter.x + cos * this.handDistance - this.recoilOffset * cos;
    const py = fighter.y + 3 + crouch * 3 + sin * this.handDistance + this.handDrop;
    this.sprite.setPosition(px, py);
    this.sprite.setRotation(this.aimAngle);
    this.sprite.setFlipY(dir < 0);
    this.sprite.setDepth(fighter.y > this.sprite.y ? 61 : 59);
    this.sprite.setVisible(true);

    /**
     * Muzzle anchor for EVERY spawn (bullets, blasts, beams, heavy bodies).
     *
     * Two corrections matter, and both were found by beams firing into the
     * floor while the sprite looked correct:
     *
     *  1. The hand sits slightly below the fighter centre so the sprite reads as
     *     a held weapon; the muzzle must still be lifted by that same amount or
     *     a grounded fighter's muzzle ends up a few pixels INSIDE the floor.
     *  2. Horizontal shots use a fixed barrel length instead of the sprite
     *     width. A long rifle sprite would otherwise spawn its muzzle past the
     *     target's own hitbox on a close shot.
     */
    const muzzleDist = Math.max(22, Math.min(34, this.sprite.displayWidth * 0.62));
    const lift = Math.max(0, py - fighter.y); // the hand drop, undone at the tip
    this.muzzleX = px + cos * muzzleDist;
    this.muzzleY = py + sin * muzzleDist - lift;

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      const t = 1 - clamp(this.flashTimer / 52, 0, 1);
      this.flash.setPosition(this.muzzleX, this.muzzleY);
      this.flash.setRotation(this.aimAngle);
      this.flash.setFlipY(dir < 0);
      this.flash.setAlpha(1 - t * 0.85);
      this.flash.setScale(this.flash.scaleX * 0.999 + 0.001, 1 - t * 0.5);
      if (this.flashTimer <= 0) this.flash.setVisible(false);
    }

    // Recoil recovers quickly.
    this.recoilOffset = Math.max(0, this.recoilOffset - dt * 0.09);
  }

  destroy() {
    this.sprite.destroy();
    this.flash.destroy();
    this.owner = null;
    this.scene = null;
  }
}

export { DEG };
