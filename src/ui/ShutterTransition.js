import { DEPTH, PALETTE, WORLD } from '../config/theme.js';

/**
 * SHUTTER TRANSITION — dual horizontal matte-black industrial blast shutters.
 *
 * Geometry: each panel is `WORLD.WIDTH / 2 + 2 = 642px` wide and 720px tall so
 * the 2px centre overlap removes any hairline seam when closed. A 2px dark-slate
 * leading bevel (#243036) rides the inner edge of each panel.
 *
 * Behaviour:
 *   close()  → panels sweep inward from the left/right edges, Cubic.easeIn
 *   open()   → panels retract outward, Cubic.easeOut
 *   Both return a Promise that resolves when motion completes.
 *
 * The same class is used by:
 *   - EffectsManager for round-to-round transitions
 *   - MenuScene / ControlsScene / ResultsScene for scene handoffs
 */
export class ShutterTransition {
  constructor(scene, { depth = DEPTH.TRANSITION } = {}) {
    this.scene = scene;
    this.depth = depth;
    this.panelW = WORLD.WIDTH / 2 + 2;
    this.closed = false;
    this._tweens = [];
    this._create();
  }

  _create() {
    const scene = this.scene;
    const h = WORLD.HEIGHT;
    this.left = scene.add
      .rectangle(-this.panelW / 2, h / 2, this.panelW, h, PALETTE.VOID)
      .setOrigin(0.5)
      .setDepth(this.depth)
      .setScrollFactor(0);
    this.right = scene.add
      .rectangle(WORLD.WIDTH + this.panelW / 2, h / 2, this.panelW, h, PALETTE.VOID)
      .setOrigin(0.5)
      .setDepth(this.depth)
      .setScrollFactor(0);

    this.bevelL = scene.add
      .rectangle(-2, h / 2, 2, h, PALETTE.SLATE_EDGE)
      .setOrigin(1, 0.5)
      .setDepth(this.depth + 1)
      .setScrollFactor(0);
    this.bevelR = scene.add
      .rectangle(WORLD.WIDTH + 2, h / 2, 2, h, PALETTE.SLATE_EDGE)
      .setOrigin(0, 0.5)
      .setDepth(this.depth + 1)
      .setScrollFactor(0);

    // Very faint rivet band so the panels read as machinery, not a gradient.
    this.bandL = scene.add
      .rectangle(-this.panelW / 2, h / 2, this.panelW, 2, PALETTE.SLATE_EDGE, 0.5)
      .setDepth(this.depth + 1)
      .setScrollFactor(0);
    this.bandR = scene.add
      .rectangle(WORLD.WIDTH + this.panelW / 2, h / 2, this.panelW, 2, PALETTE.SLATE_EDGE, 0.5)
      .setDepth(this.depth + 1)
      .setScrollFactor(0);

    this._sync();
  }

  get leftOpenX() {
    return -this.panelW / 2;
  }

  get leftClosedX() {
    return WORLD.WIDTH / 2;
  }

  get rightOpenX() {
    return WORLD.WIDTH + this.panelW / 2;
  }

  get rightClosedX() {
    return WORLD.WIDTH / 2;
  }

  _sync() {
    this.bevelL.x = this.left.x + this.panelW / 2 - 2;
    this.bevelR.x = this.right.x - this.panelW / 2 + 2;
    this.bandL.x = this.left.x;
    this.bandR.x = this.right.x;
  }

  _killTweens() {
    for (const t of this._tweens) t.stop();
    this._tweens.length = 0;
  }

  /** Sweep inward to full black. Resolves when the screen is covered. */
  close(durationMs = 280) {
    this._killTweens();
    this.closed = true;
    if (durationMs <= 0) {
      this.left.x = this.leftClosedX;
      this.right.x = this.rightClosedX;
      this._sync();
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this._tweens.push(
        this.scene.tweens.add({
          targets: this.left,
          x: this.leftClosedX,
          duration: durationMs,
          ease: 'Cubic.easeIn',
          onUpdate: () => this._sync(),
        }),
      );
      this._tweens.push(
        this.scene.tweens.add({
          targets: this.right,
          x: this.rightClosedX,
          duration: durationMs,
          ease: 'Cubic.easeIn',
          onUpdate: () => this._sync(),
          onComplete: () => {
            this._sync();
            resolve();
          },
        }),
      );
    });
  }

  /** Retract outward to reveal the screen. Resolves when fully open. */
  open(durationMs = 280) {
    this._killTweens();
    this.closed = false;
    if (durationMs <= 0) {
      this.left.x = this.leftOpenX;
      this.right.x = this.rightOpenX;
      this._sync();
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this._tweens.push(
        this.scene.tweens.add({
          targets: this.left,
          x: this.leftOpenX,
          duration: durationMs,
          ease: 'Cubic.easeOut',
          onUpdate: () => this._sync(),
        }),
      );
      this._tweens.push(
        this.scene.tweens.add({
          targets: this.right,
          x: this.rightOpenX,
          duration: durationMs,
          ease: 'Cubic.easeOut',
          onUpdate: () => this._sync(),
          onComplete: () => {
            this._sync();
            resolve();
          },
        }),
      );
    });
  }

  /** Cover the screen immediately (used at scene boot). */
  closeInstant() {
    this._killTweens();
    this.closed = true;
    this.left.x = this.leftClosedX;
    this.right.x = this.rightClosedX;
    this._sync();
  }

  openInstant() {
    this._killTweens();
    this.closed = false;
    this.left.x = this.leftOpenX;
    this.right.x = this.rightOpenX;
    this._sync();
  }

  /** Opacity control for scene handoffs (e.g. fading a shutter out). */
  setAlpha(alpha) {
    for (const obj of [this.left, this.right, this.bevelL, this.bevelR, this.bandL, this.bandR]) {
      obj.setAlpha(alpha);
    }
  }

  destroy() {
    this._killTweens();
    this.left?.destroy();
    this.right?.destroy();
    this.bevelL?.destroy();
    this.bevelR?.destroy();
    this.bandL?.destroy();
    this.bandR?.destroy();
    this.left = this.right = this.bevelL = this.bevelR = this.bandL = this.bandR = null;
    this.scene = null;
  }
}
