import Phaser from 'phaser';
import { DEPTH } from '../config/theme.js';
import { COLLISION, COLLISION_MASKS } from '../config/physicsConfig.js';
import { gridRectToWorldCenter } from '../utils/MathUtils.js';

/**
 * DESTRUCTIBLE BLOCK — material-backed terrain block with a 3-stage damage
 * state machine (cracked → heavy damage → destroyed).
 *
 * Chunk 1 ships the complete interface so Chunk 2 (fracture propagation,
 * structural constraint load) only needs to deepen the internals:
 *   damage(amount, hitPoint, sourceId)   routed from CombatManager/Projectile
 *   onDestroyed callback                 constraint release + debris spawn
 *   getStage()/getIntegrity()            read by DebugOverlay + HUD
 *
 * HP and material tuning comes from PhysicsManager.getMaterial(name), which is
 * runtime-extensible through registerMaterialProfile.
 */
export class DestructibleBlock {
  constructor(scene, deps, def) {
    this.scene = scene;
    this.$ = deps; // { physics, effects, audio }
    this.def = def; // { col, row, w, h, material, texture, id, static }
    this.materialName = def.material ?? 'wood';
    this.material = deps.physics.getMaterial(this.materialName);
    this.maxHp = this.material.blockHp ?? 60;
    this.hp = this.maxHp;
    this.stage = 0;
    this.destroyed = false;
    this.body = null;
    this.sprite = null;
    this.angleDeg = def.angle ?? 0;
    this.id = def.id ?? `block_${def.col}_${def.row}`;
    this._lastDamage = 0;
  }

  create() {
    const { col, row, w = 1, h = 1 } = this.def;
    const centre = gridRectToWorldCenter(col, row, w, h);
    const width = w * 58;
    const height = h * 58;
    const isStatic = this.def.static ?? false;

    this.body = this.scene.matter.add.rectangle(centre.x, centre.y, width, height, {
      label: `block_${this.materialName}`,
      isStatic,
      chamfer: { radius: 3 },
      friction: this.material.friction,
      frictionStatic: this.material.frictionStatic,
      frictionAir: this.material.frictionAir,
      restitution: this.material.restitution,
      density: this.material.density,
      sleepThreshold: 60,
      angle: (this.angleDeg * Math.PI) / 180,
      collisionFilter: {
        category: COLLISION.BLOCK,
        mask: COLLISION_MASKS.BLOCK,
        group: 0,
      },
    });
    this.body.ffKind = 'block';
    this.body.ffBlock = this;
    this.$.physics.addBody(this.body, { kind: 'block' });

    // Visual: 58px tiles are baked; larger blocks tile the sprite via a
    // RenderTexture-free approach (multiple images) so damage tint can be
    // applied per tile cleanly.
    this.sprites = [];
    const baseKey = this.def.texture ?? `block_${this.materialName}`;
    for (let cx = 0; cx < w; cx++) {
      for (let cy = 0; cy < h; cy++) {
        const img = this.scene.add.image(
          centre.x - width / 2 + 29 + cx * 58,
          centre.y - height / 2 + 29 + cy * 58,
          baseKey,
        );
        img.setDepth(DEPTH.ARENA_STRUCT);
        img.setRotation(this.body.angle);
        this.sprites.push(img);
      }
    }
    this.sprite = this.sprites[0] ?? null;

    // Crack overlays (drawn as Graphics, toggled per stage).
    this.crackGfx = this.scene.add.graphics();
    this.crackGfx.setDepth(DEPTH.ARENA_STRUCT + 1);
    this._drawCracks();
    return this;
  }

  /** 3-stage integrity: 100%-67% clean, 66%-34% cracked, 33%-1% heavy. */
  getStage() {
    const ratio = this.hp / this.maxHp;
    if (ratio > 0.66) return 0;
    if (ratio > 0.33) return 1;
    return 2;
  }

  getIntegrity() {
    return this.hp / this.maxHp;
  }

  /**
   * CHUNK 2 HOOK — DestructibleBlock.damage(). Returns actual damage applied.
   * Projectiles and explosions both call this through DestructionManager.
   */
  damage(amount, hitPoint = null, sourceId = 'unknown') {
    if (this.destroyed || amount <= 0) return 0;
    const applied = Math.min(this.hp, amount);
    this.hp -= applied;
    this.stage = this.getStage();
    this._flashDamage();
    this._drawCracks();
    this.$.audio?.play?.(this.material.hitSound ?? 'impact_wood');

    if (hitPoint) {
      const debrisTexture = `debris_${this.materialName === 'ice' ? 'ice' : this.materialName === 'stone' ? 'stone' : 'wood'}`;
      this.$.effects?.debrisPuff?.(hitPoint.x, hitPoint.y, debrisTexture, 3);
    }
    void sourceId;

    if (this.hp <= 0) this.destroyBlock(hitPoint);
    return applied;
  }

  _flashDamage() {
    for (const img of this.sprites) {
      img.setTint(0xffffff);
      img.setTintMode(Phaser.TintModes.FILL);
      img.setAlpha(0.86);
    }
    this.scene.time.delayedCall(70, () => {
      for (const img of this.sprites) {
        if (img.active) {
          img.clearTint();
          img.setAlpha(1);
        }
      }
    });
  }

  _drawCracks() {
    const g = this.crackGfx;
    if (!g || !this.body) return;
    g.clear();
    if (this.stage === 0) return;
    const { col, row, w = 1, h = 1 } = this.def;
    const centre = gridRectToWorldCenter(col, row, w, h);
    const width = w * 58;
    const height = h * 58;
    const rngSeed = (col * 31 + row * 17 + this.stage * 7) | 0;
    let seed = rngSeed || 1;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    g.lineStyle(1.6, 0x1a120c, this.stage === 1 ? 0.32 : 0.55);
    const crackCount = this.stage === 1 ? 3 : 6;
    for (let i = 0; i < crackCount; i++) {
      const sx = centre.x - width / 2 + rand() * width;
      const sy = centre.y - height / 2 + rand() * height;
      g.beginPath();
      g.moveTo(sx, sy);
      let cx = sx;
      let cy = sy;
      const segs = 2 + Math.floor(rand() * 3);
      for (let s = 0; s < segs; s++) {
        cx += (rand() - 0.5) * 22;
        cy += (rand() - 0.2) * 18;
        g.lineTo(cx, cy);
      }
      g.strokePath();
    }
    // Heavy stage: missing chunk shading at the corners.
    if (this.stage === 2) {
      g.fillStyle(0x000000, 0.12);
      g.fillRect(centre.x - width / 2, centre.y - height / 2, width * 0.24, height * 0.24);
    }
  }

  /** Shatter: remove the body, spawn debris, notify destruction listeners. */
  destroyBlock(hitPoint = null) {
    if (this.destroyed) return;
    this.destroyed = true;
    const centre = this.body
      ? { x: this.body.position.x, y: this.body.position.y }
      : gridRectToWorldCenter(this.def.col, this.def.row, this.def.w ?? 1, this.def.h ?? 1);

    const debris = `debris_${this.materialName === 'ice' ? 'ice' : this.materialName === 'stone' ? 'stone' : 'wood'}`;
    this.$.effects?.debrisPuff?.(
      hitPoint?.x ?? centre.x,
      hitPoint?.y ?? centre.y,
      debris,
      10,
    );
    this.$.effects?.debrisPuff?.(centre.x, centre.y, 'fx_smoke', 5);
    this.$.effects?.shake?.(3);
    this.$.audio?.play?.('impact_wood');

    for (const img of this.sprites) img.destroy();
    this.sprites = [];
    this.sprite = null;
    this.crackGfx?.destroy();
    this.crackGfx = null;

    if (this.body) {
      this.$.physics.removeBody(this.body);
      this.scene?.matter?.world?.remove?.(this.body);
      this.body = null;
    }
    this.onDestroyed?.(this);
  }

  reset() {
    this.destroyed = false;
    this.hp = this.maxHp;
    this.stage = 0;
  }

  destroy() {
    for (const img of this.sprites ?? []) img.destroy();
    this.sprites = [];
    this.sprite = null;
    this.crackGfx?.destroy();
    this.crackGfx = null;
    if (this.body) {
      this.$.physics.removeBody(this.body);
      this.scene?.matter?.world?.remove?.(this.body);
      this.body = null;
    }
    this.onDestroyed = null;
    this.scene = null;
  }
}
