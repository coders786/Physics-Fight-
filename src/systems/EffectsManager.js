import Phaser from 'phaser';
import { DEPTH, WORLD, PALETTE } from '../config/theme.js';
import { clamp, Easings } from '../utils/MathUtils.js';
import { ShutterTransition } from '../ui/ShutterTransition.js';

/**
 * EFFECTS MANAGER — presentation-only. Nothing here mutates gameplay state.
 *
 * Contains:
 *   - pooled particle bursts (sparks, smoke, debris puffs, void mist)
 *   - procedural hit-stop driven by a virtual clock (works with manual stepping)
 *   - trauma-based camera shake (max 11px, exponential decay)
 *   - screen flash + blast ring, muzzle flashes
 *   - the horizontal black shutter transition panels
 *
 * Design note on hit-stop: PhysicsManager already runs on a fixed accumulator;
 * we lower its timeScale (and bullet-time) directly rather than reimplementing
 * a second clock. EffectsManager.requestHitStop() is the single entry point.
 */
export class EffectsManager {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics }
    this.physics = deps.physics;
    this.camera = scene.cameras.main;
    this._hitStopMs = 0;
    this._trauma = 0;
    this._shakeSeed = 0;
    this._flash = null;
    this._rings = [];
    this._sparkEmitter = null;
    this._smokeEmitter = null;
    this._debrisEmitter = null;
    this._muzzlePool = [];
    this._activeMuzzles = [];
    this._slowMoScale = 1;
    this._slowMoTimer = 0;
    this.enabled = true;
  }

  init() {
    this.camera.setRoundPixels(false);
    this._createEmitters();
    this._createOverlay();
    return this;
  }

  _createEmitters() {
    const scene = this.scene;
    if (scene.textures.exists('fx_spark')) {
      this._sparkEmitter = scene.add.particles(0, 0, 'fx_spark', {
        lifespan: { min: 160, max: 420 },
        speed: { min: 70, max: 330 },
        scale: { start: 1.15, end: 0 },
        quantity: 0,
        blendMode: 'ADD',
        emitting: false,
        gravityY: 420,
      });
      this._sparkEmitter.setDepth(DEPTH.FX_FOREGROUND);
    }
    if (scene.textures.exists('fx_smoke')) {
      this._smokeEmitter = scene.add.particles(0, 0, 'fx_smoke', {
        lifespan: { min: 380, max: 900 },
        speed: { min: 12, max: 90 },
        scale: { start: 0.7, end: 1.8 },
        alpha: { start: 0.5, end: 0 },
        quantity: 0,
        emitting: false,
      });
      this._smokeEmitter.setDepth(DEPTH.FX_FOREGROUND - 1);
    }
    if (scene.textures.exists('debris_wood')) {
      this._debrisEmitter = scene.add.particles(0, 0, 'debris_wood', {
        lifespan: { min: 500, max: 1100 },
        speed: { min: 60, max: 260 },
        gravityY: 700,
        rotate: { min: 0, max: 360 },
        scale: { start: 0.85, end: 0.4 },
        quantity: 0,
        emitting: false,
      });
      this._debrisEmitter.setDepth(DEPTH.DYNAMIC_OBJ + 2);
    }
  }

  _createOverlay() {
    const scene = this.scene;
    // Full-screen additive flash used by explosions / KO.
    this._flash = scene.add.rectangle(WORLD.WIDTH / 2, WORLD.HEIGHT / 2, WORLD.WIDTH, WORLD.HEIGHT, 0xffffff, 0);
    this._flash.setDepth(DEPTH.FX_FOREGROUND + 5);
    this._flash.setBlendMode('ADD');
    this._flash.setScrollFactor(0);
    this._flash.setVisible(false);

    // Blast rings.
    for (let i = 0; i < 4; i++) {
      const ring = scene.add.image(0, 0, 'fx_ring');
      ring.setDepth(DEPTH.FX_FOREGROUND);
      ring.setBlendMode('ADD');
      ring.setVisible(false);
      this._rings.push({ image: ring, active: false, age: 0, life: 0, startScale: 0.3, endScale: 1.8, alpha: 0.8 });
    }

    // Muzzle flashes (small pool, additive).
    for (let i = 0; i < 10; i++) {
      const img = scene.add.image(0, 0, 'fx_muzzle');
      img.setDepth(DEPTH.FX_FOREGROUND - 2);
      img.setBlendMode('ADD');
      img.setVisible(false);
      img.setOrigin(0, 0.5);
      this._muzzlePool.push({ image: img, active: false, age: 0, life: 70, baseScale: 1 });
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Camera shake (trauma model)                                       */
  /* ------------------------------------------------------------------ */

  /** `amp` in 0..11 px-ish units; accumulates but never exceeds 11px. */
  shake(amp = 1) {
    if (!this.enabled) return;
    this._trauma = clamp(this._trauma + amp * 0.09, 0, 1);
  }

  /** Direct camera kick used by explosions that need an immediate punch. */
  kickShake(strength = 6) {
    this._trauma = clamp(this._trauma + strength * 0.03, 0, 1);
  }

  _updateShake(dt) {
    if (this._trauma <= 0) {
      if (this._cameraOffsetActive) {
        this.camera.setScroll(0, 0);
        this._cameraOffsetActive = false;
      }
      return;
    }
    this._trauma = Math.max(0, this._trauma - dt * 0.0032);
    this._shakeSeed += 1;
    const maxPx = 11;
    const amp = this._trauma * this._trauma * maxPx;
    // Cheap deterministic pseudo-noise.
    const nx = Math.sin(this._shakeSeed * 13.71) * Math.cos(this._shakeSeed * 4.17);
    const ny = Math.sin(this._shakeSeed * 9.23 + 1.7) * Math.cos(this._shakeSeed * 2.81);
    this.camera.setScroll(nx * amp, ny * amp);
    this._cameraOffsetActive = true;
  }

  /* ------------------------------------------------------------------ */
  /*  Hit-stop + slow motion                                            */
  /* ------------------------------------------------------------------ */

  /** Freeze the simulation for `ms` (scaled down when already frozen). */
  hitStop(ms = 0) {
    if (!ms || ms <= 0) return;
    this._hitStopMs = Math.max(this._hitStopMs, clamp(ms, 0, 90));
  }

  /** Dramatic slow motion used during KO_FREEZE and RESULT_BANNER. */
  setSlowMotion(scale = 0.18, durationMs = 520) {
    this._slowMoScale = clamp(scale, 0.05, 1);
    this._slowMoTimer = Math.max(0, durationMs);
    this.physics.setTimeScale(this._slowMoScale);
  }

  clearSlowMotion() {
    this._slowMoTimer = 0;
    this._slowMoScale = 1;
    this.physics.setTimeScale(1);
  }

  /* ------------------------------------------------------------------ */
  /*  Particles                                                         */
  /* ------------------------------------------------------------------ */

  _emitAt(emitter, x, y, count, config = {}) {
    if (!emitter) return;
    emitter.setPosition(x, y);
    if (config.tint) emitter.setParticleTint?.(config.tint);
    emitter.explode(count, x, y);
  }

  hitSpark(x, y, { type = 'generic', damage = 0, attackerId = 0 } = {}) {
    void attackerId;
    const count = type === 'explosion' ? 6 : damage > 18 ? 14 : damage > 8 ? 9 : 6;
    this._emitAt(this._sparkEmitter, x, y, count);
    if (type === 'explosion') {
      this._emitAt(this._smokeEmitter, x, y, 4);
    }
  }

  impactBurst(x, y, { heavy = false, color = 0xd8b05a, small = false } = {}) {
    this._emitAt(this._sparkEmitter, x, y, heavy ? 22 : small ? 4 : 8);
    if (heavy) {
      this._emitAt(this._smokeEmitter, x, y, 6);
      this.ring(x, y, { startScale: 0.3, endScale: 1.25, life: 260, alpha: 0.7 });
      this.flash(0.16, 120);
    }
    void color;
  }

  explosion(x, y, radius = 120) {
    this._emitAt(this._sparkEmitter, x, y, 30);
    this._emitAt(this._smokeEmitter, x, y, 12);
    this._emitAt(this._debrisEmitter, x, y, 10);
    this.ring(x, y, {
      startScale: 0.2,
      endScale: (radius * 2) / 128,
      life: 320,
      alpha: 0.9,
    });
    this.flash(0.28, 160);
    this.kickShake(9);
  }

  voidPoof(x, y) {
    this._emitAt(this._smokeEmitter, x, y, 14);
    this._emitAt(this._sparkEmitter, x, y, 10);
  }

  muzzleFlash(x, y, { angle = 0, scale = 1 } = {}) {
    const item = this._muzzlePool.find((m) => !m.active);
    if (!item) return;
    item.active = true;
    item.age = 0;
    item.life = 62;
    item.baseScale = scale * (0.85 + Math.random() * 0.3);
    item.image.setPosition(x, y);
    item.image.setRotation(angle);
    item.image.setFlipY(Math.cos(angle) < 0);
    item.image.setScale(item.baseScale);
    item.image.setAlpha(0.95);
    item.image.setVisible(true);
  }

  debrisPuff(x, y, texture = 'debris_wood', count = 4) {
    if (this._debrisEmitter) {
      this._debrisEmitter.setTexture(texture);
      this._emitAt(this._debrisEmitter, x, y, count);
    }
  }

  ring(x, y, { startScale = 0.3, endScale = 1.4, life = 300, alpha = 0.8 } = {}) {
    const item = this._rings.find((r) => !r.active);
    if (!item) return;
    item.active = true;
    item.age = 0;
    item.life = life;
    item.startScale = startScale;
    item.endScale = endScale;
    item.alpha = alpha;
    item.image.setPosition(x, y);
    item.image.setScale(startScale);
    item.image.setAlpha(alpha);
    item.image.setVisible(true);
  }

  flash(strength = 0.2, durationMs = 140) {
    if (!this._flash) return;
    this._flash.setFillStyle(0xffffff, 1);
    this._flash.setAlpha(strength);
    this._flash.setVisible(true);
    this._flash._ffLife = durationMs;
    this._flash._ffAge = 0;
    this._flash._ffStrength = strength;
  }

  /* ------------------------------------------------------------------ */
  /*  Update                                                            */
  /* ------------------------------------------------------------------ */

  update(dt) {
    if (!this.enabled) return;

    // ---- Hit-stop clock ----
    if (this._hitStopMs > 0) {
      this._hitStopMs -= dt;
      // While frozen, the simulation barely advances (0.02x)
      if (this._slowMoTimer <= 0) this.physics.setTimeScale(0.02);
      if (this._hitStopMs <= 0 && this._slowMoTimer <= 0) this.physics.setTimeScale(1);
    }

    // ---- Slow-motion timer ----
    if (this._slowMoTimer > 0) {
      this._slowMoTimer -= dt;
      if (this._slowMoTimer <= 0) {
        this.clearSlowMotion();
      }
    }

    this._updateShake(dt);

    // ---- Flash ----
    if (this._flash?._ffLife > 0) {
      this._flash._ffAge += dt;
      const t = clamp(this._flash._ffAge / this._flash._ffLife, 0, 1);
      this._flash.setAlpha(this._flash._ffStrength * (1 - t) * (1 - t));
      if (t >= 1) this._flash.setVisible(false);
    }

    // ---- Rings ----
    for (const item of this._rings) {
      if (!item.active) continue;
      item.age += dt;
      const t = clamp(item.age / item.life, 0, 1);
      const s = item.startScale + (item.endScale - item.startScale) * Easings.cubicOut(t);
      item.image.setScale(s);
      item.image.setAlpha(item.alpha * (1 - t));
      if (t >= 1) {
        item.active = false;
        item.image.setVisible(false);
      }
    }

    // ---- Muzzle flashes ----
    for (const item of this._muzzlePool) {
      if (!item.active) continue;
      item.age += dt;
      const t = clamp(item.age / item.life, 0, 1);
      item.image.setAlpha(0.95 * (1 - t));
      item.image.setScale(item.baseScale * (1 + t * 0.6));
      if (t >= 1) {
        item.active = false;
        item.image.setVisible(false);
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Shutter transition (exposed here so scenes share one implementation) */
  /* ------------------------------------------------------------------ */

  /**
   * Build the dual horizontal shutters. Reuses the canonical
   * ShutterTransition implementation so every scene shares one geometry.
   */
  createShutter() {
    if (this._shutter) return this._shutter;
    this._shutter = new ShutterTransition(this.scene, { depth: DEPTH.TRANSITION });
    return this._shutter;
  }

  /**
   * Animate shutters. `close` sweeps inward (Cubic.easeIn), `open` retracts
   * outward (Cubic.easeOut). Returns a Promise resolved when motion completes.
   */
  animateShutter(close, durationMs = 280, onComplete) {
    const shutter = this.createShutter();
    const promise = close ? shutter.close(durationMs) : shutter.open(durationMs);
    promise.then(() => onComplete?.());
    return promise;
  }

  closeShutterInstant() {
    this.createShutter().closeInstant();
  }

  openShutterInstant() {
    this.createShutter().openInstant();
  }

  /* ------------------------------------------------------------------ */

  reset() {
    this.clearSlowMotion();
    this._hitStopMs = 0;
    this._trauma = 0;
    this.camera.setScroll(0, 0);
    this._cameraOffsetActive = false;
    for (const item of this._rings) {
      item.active = false;
      item.image?.setVisible(false);
    }
    for (const item of this._muzzlePool) {
      item.active = false;
      item.image?.setVisible(false);
    }
    this._flash?.setVisible(false);
    if (this._shutter) this._shutter.openInstant();
  }

  destroy() {
    this.reset();
    this._sparkEmitter?.destroy();
    this._smokeEmitter?.destroy();
    this._debrisEmitter?.destroy();
    this._flash?.destroy();
    for (const r of this._rings) r.image?.destroy();
    for (const m of this._muzzlePool) m.image?.destroy();
    this._rings.length = 0;
    this._muzzlePool.length = 0;
    this._shutter?.destroy();
    this._shutter = null;
    this.camera = null;
  }
}

export { Phaser };
