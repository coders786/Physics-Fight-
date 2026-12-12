import Phaser from 'phaser';
import { DEPTH } from '../config/theme.js';
import { COLLISION, COLLISION_MASKS } from '../config/physicsConfig.js';
import { bodyToGameObject } from '../utils/CollisionUtils.js';

/**
 * PROJECTILE — pooled Matter body + sprite with swept-ray collision safety.
 *
 * Design notes:
 *  - Created as a Matter circle body with `isBullet: true` for fast movers.
 *  - The sprite is NOT the physics body's gameObject (body is created directly
 *    through `scene.matter.add.circle`) — Projectile owns both and syncs.
 *  - Per fixed tick, the previous position is raycast against fighters so a
 *    26px/tick bullet can never tunnel through a 52px fighter.
 *  - On hit it calls CombatManager.applyDamage (never mutates HP itself).
 *  - Explosive rockets call `explode()` and radial-damage nearby fighters.
 */
export class Projectile {
  constructor(scene, deps) {
    this.scene = scene;
    this.deps = deps; // { physics, combat, effects, projectilesOwner }
    this.active = false;
    this.body = null;
    this.sprite = null;
    this.trail = null;

    this.ownerId = 0;
    this.weaponId = null;
    this.damage = 0;
    this.knockback = { x: 0, y: 0 };
    this.explosion = null;
    this.hitStopMs = 0;
    this.shakeAmp = 0;
    this.lifeMs = 0;
    this.ageMs = 0;
    this.bullet = false;
    this.texture = 'proj_bullet';
    this.radius = 4;
    this.prevX = 0;
    this.prevY = 0;
    this.hitSomething = false;
    this._released = true;

    /* ---- Chunk 3: bounce / pierce / cage -------------------------------- */
    /** Plasma: how many bounces are left and how damage decays. */
    this.maxBounces = 0;
    this.bounces = 0;
    this.bounceDamageMult = 1;
    this.bounceDeviationDeg = 0;
    this.hitsOwnerAfterBounce = false;
    this.bounceSeed = 0;
    /** Sniper: pass through N wood/ice tiles at reduced damage. */
    this.pierceTerrain = 0;
    this.piercedTerrain = 0;
    this.pierceDamageMult = 0.5;
    /** Cage shell: turn into a cage on any impact. */
    this.cageShell = false;
    /** Small radial query exposed to blast consumers (Chunk 4 hook). */
    this.accel = 0;
    this.maxSpeed = 0;
  }

  /** One-time construction: sprite, trail stub, deferred body (body recreated per spawn). */
  create() {
    this.sprite = this.scene.add.image(0, 0, 'proj_bullet');
    this.sprite.setDepth(DEPTH.PROJECTILES);
    this.sprite.setVisible(false);
    if (this.scene.textures.exists('px_glow')) {
      this.trail = this.scene.add.image(0, 0, 'px_glow');
      this.trail.setDepth(DEPTH.PROJECTILES - 1);
      this.trail.setBlendMode('ADD');
      this.trail.setVisible(false);
    }
    return this;
  }

  /**
   * Configure and activate. `spawn` carries everything from WeaponBehaviors.
   */
  reset(spawn) {
    if (!spawn) {
      this.deactivate();
      return;
    }
    const { x, y, angle, speed, damage, knockback, projectile = {}, ownerId } = spawn;
    this.ownerId = ownerId;
    this.weaponId = spawn.weaponId ?? 'handgun';
    this.damage = damage ?? 0;
    this.knockback = knockback ?? { x: 0, y: 0 };
    this.explosion = spawn.explosion ?? null;
    this.hitStopMs = spawn.hitStopMs ?? 0;
    this.shakeAmp = (spawn.explosion?.shake ?? spawn.shake ?? 0);
    this.lifeMs = projectile.lifeMs ?? 1400;
    this.ageMs = 0;
    this.bullet = !!projectile.bullet;
    this.radius = projectile.radius ?? 4;
    this.texture = projectile.texture ?? 'proj_bullet';
    this.gravityScale = projectile.gravityScale ?? 0;
    this.hitSomething = false;
    this.explodeOnImpact = !!projectile.explodeOnImpact;
    this.tracer = spawn.tracer ?? null;

    this.maxBounces = spawn.maxBounces ?? 0;
    this.bounces = 0;
    this.bounceDamageMult = spawn.bounceDamageMult ?? 1;
    this.bounceDeviationDeg = spawn.bounceDeviationDeg ?? 0;
    this.hitsOwnerAfterBounce = !!spawn.hitsOwnerAfterBounce;
    this.bounceSeed = spawn.seed ?? 0;
    this.pierceTerrain = spawn.pierceTerrain ?? 0;
    this.piercedTerrain = 0;
    this.pierceDamageMult = spawn.pierceDamageMult ?? 0.5;
    this.cageShell = !!spawn.cageShell;
    this.accel = spawn.accel ?? 0;
    this.maxSpeed = spawn.maxSpeed ?? 0;

    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed;
    // Clear the shooter's own 52px collider so the first solver step cannot
    // push the projectile sideways.
    const spawnClear = this.radius + 14;
    const sx = x + Math.cos(angle) * spawnClear;
    const sy = y + Math.sin(angle) * spawnClear;

    // Sensor body: projectile hits are resolved by the deterministic per-tick
    // sweep in ProjectileSystem, never by Matter's solver. A solid projectile
    // gets physically bounced by crates/terrain (and can stick), which makes
    // hits feel random. The body still moves through Matter so velocity,
    // friction and the manual gravity remain engine-driven.
    this.body = this.scene.matter.add.circle(sx, sy, this.radius, {
      isSensor: true,
      isStatic: false,
      isBullet: true,
      restitution: projectile.restitution ?? 0.2,
      frictionAir: projectile.frictionAir ?? 0.005,
      density: 0.0006,
      // Always opt out of engine gravity: ProjectileSystem applies gravity
      // manually at `ffGravity` scale. Without this a 0.05-scale bullet still
      // receives 1.0x engine gravity and dives into the floor.
      ignoreGravity: true,
      collisionFilter: {
        category: COLLISION.PROJECTILE,
        mask: COLLISION_MASKS.PROJECTILE,
        group: 0,
      },
      sleepThreshold: Infinity,
    });
    // NOTE: this Matter build has no per-body gravityScale support, so vertical
    // gravity for projectiles is applied manually by ProjectileSystem.
    this.body.ffGravity = this.gravityScale;
    this.body.ffKind = 'projectile';
    this.body.ffOwner = ownerId;
    this.body.ffWeapon = this.weaponId;
    this.scene.matter.body.setVelocity(this.body, { x: vx, y: vy });
    // The owning fighter must not collide with their own shot during the
    // initial travel window (self-damage only happens via explosions).
    this.body.ffIgnore = ownerId;
    this.body.ffIgnoreTicks = 0;
    this.deps.physics.addBody(this.body, { kind: 'projectile' });

    this.sprite.setTexture(this.texture);
    this.sprite.setVisible(true);
    this.sprite.setPosition(sx, sy);
    this.sprite.setRotation(angle);
    if (this.bullet) this.sprite.setScale(0.9);
    else this.sprite.setScale(1);

    if (this.trail) {
      this.trail.setVisible(true);
      this.trail.setAlpha(this.bullet ? 0.18 : 0.3);
      this.trail.setScale(this.bullet ? 0.3 : 0.5);
    }
    this.prevX = sx;
    this.prevY = sy;
    this.active = true;
    this._released = false;
    return this;
  }

  /** Fixed-tick update: moves smoothly, raycasts, resolves collisions. */
  fixedUpdate(tickTimeMs) {
    if (!this.active || !this.body) return;
    this.ageMs += tickTimeMs;

    // ---- Rocket acceleration and speed clamp ---------------------------
    if (this.accel > 0) {
      const v = this.body.velocity;
      const speed = Math.hypot(v.x, v.y) || 0.0001;
      const cap = this.maxSpeed > 0 ? this.maxSpeed : speed;
      if (speed < cap) {
        const next = Math.min(cap, speed + this.accel);
        this.scene.matter.body.setVelocity(this.body, {
          x: (v.x / speed) * next,
          y: (v.y / speed) * next,
        });
      }
    }

    const x = this.body.position.x;
    const y = this.body.position.y;

    // ---- Deterministic swept hit test ---------------------------------
    // Matter's collisionstart stream is not dependable for tiny fast bodies
    // (a bullet can be inside a wall for several ticks without a pair being
    // emitted). A per-tick ray from the previous position to the current one
    // is exact, catches tunnelling and needs no event plumbing.
    const sweepWidth = Math.max(7, this.radius * 1.8);
    // The segment begins inside the shooter's collider (the muzzle sits at the
    // body edge). Walk forward past the owner instead of dropping the start of
    // the path, so nothing between the muzzle and the current position is lost.
    const dirX = x - this.prevX;
    const dirY = y - this.prevY;
    const segLen = Math.hypot(dirX, dirY) || 1;
    const owner = this.deps.projectiles
      .getFighters()
      .find((f) => f.playerId === this.ownerId);
    let skip = 0;
    if (owner?.body) {
      const clearance = (owner.body.circleRadius ?? 26) + this.radius + 2;
      const ownerDist = Math.hypot(x - owner.body.position.x, y - owner.body.position.y);
      if (ownerDist < clearance) skip = Math.min(segLen, clearance * 0.5);
    }
    const fromX = this.prevX + (dirX / segLen) * skip;
    const fromY = this.prevY + (dirY / segLen) * skip;
    const hit = this.deps.projectiles.sweep(this, fromX, fromY, x, y, sweepWidth);
    if (hit) {
      if (hit.fighter) this.impact(hit.fighter, { x: hit.x, y: hit.y });
      else this.impactWorld(hit.body, { x: hit.x, y: hit.y });
      return;
    }

    this.prevX = x;
    this.prevY = y;

    // Sprite follows body.
    this.sprite.setPosition(x, y);
    const angle = Math.atan2(this.body.velocity.y, this.body.velocity.x);
    this.sprite.setRotation(angle);

    if (this.trail) {
      this.trail.setPosition(x, y);
      this.trail.setRotation(angle);
    }

    if (this.ageMs >= this.lifeMs) {
      if (this.explosion) this.explode(x, y);
      else this.deactivate();
    }
  }

  /**
   * Terrain/block/prop hit from the deterministic sweep.
   * Bullets spark and vanish; rockets explode and can fracture blocks.
   */
  impactWorld(body, point) {
    if (!this.active) return;
    const { x, y } = point;

    // ---- Cage shell: any impact becomes a physical cage (spec 3.4) ------
    if (this.cageShell) {
      this.deps.projectiles.onCageShellImpact?.(this, x, y);
      this.deactivate();
      return;
    }

    // Crates and destructible blocks take real damage from any round.
    const material = body?.ffMaterial ?? null;
    if (body && (body.ffKind === 'block' || body.ffKind === 'prop')) {
      const target = this.deps.projectiles.destruction?.getBlockByBody?.(body);
      if (target) {
        this.deps.projectiles.destruction.damageBlock(
          target,
          this.bullet ? Math.max(12, this.damage * 2.4) : Math.max(40, this.damage * 5),
          { x, y },
          this.weaponId,
        );
      }
    }

    // ---- Sniper pierce: one wood/ice tile at half damage, stone stops ----
    if (this.pierceTerrain > 0) {
      const isStone = material === 'stone' || material === 'steel' || material === 'snow';
      if (!isStone && this.piercedTerrain < this.pierceTerrain) {
        this.piercedTerrain += 1;
        this.damage *= this.pierceDamageMult;
        this.bounces = 0;
        this.deps.effects?.impactBurst?.(x, y, { heavy: false, color: 0xfff0c0 });
        // Keep flying through: no deactivate.
        return;
      }
      // Stone (or the pierce budget) stops the round.
      if (isStone) {
        this.deps.effects?.impactBurst?.(x, y, { heavy: false, color: 0x9aa4a8 });
        this.deactivate();
        return;
      }
    }

    // ---- Plasma bounce -------------------------------------------------
    if (this.maxBounces > 0) {
      if (this.bounces >= this.maxBounces) {
        this.deactivate();
        return;
      }
      this.bounces += 1;
      this._bounceOff(body, x, y);
      return;
    }

    if (this.explosion) {
      this.explode(x, y);
      return;
    }
    this.deps.effects?.impactBurst?.(x, y, { heavy: false, color: 0xbfd4d6, small: true });
    this.deactivate();
  }

  /**
   * Reflect the projectile off a surface with a seeded 0..6 degree deviation,
   * decay its damage, and let it start hitting its owner (spec 3.4, plasma).
   */
  _bounceOff(body, x, y) {
    this.damage *= this.bounceDamageMult;
    this.maxBounces = Math.max(0, this.maxBounces - 1);
    this.hitSomething = false;

    // Use the contact normal when Matter gives us one; otherwise invert the
    // dominant velocity axis against the body's bounds.
    let nx = 0;
    let ny = 0;
    const pos = body?.position;
    if (pos) {
      const b = body.bounds;
      const cx = (b.min.x + b.max.x) / 2;
      const cy = (b.min.y + b.max.y) / 2;
      const dx = x - cx;
      const dy = y - cy;
      const w = (b.max.x - b.min.x) / 2 || 1;
      const h = (b.max.y - b.min.y) / 2 || 1;
      if (Math.abs(dx / w) > Math.abs(dy / h)) nx = Math.sign(dx) || 1;
      else ny = Math.sign(dy) || -1;
    } else {
      ny = -1;
    }

    const v = this.body.velocity;
    let vx = v.x;
    let vy = v.y;
    if (nx !== 0) vx = Math.abs(vx) * nx;
    if (ny !== 0) vy = Math.abs(vy) * ny;
    if (nx === 0 && ny === 0) vy = -Math.abs(vy);

    // Seeded deviation: deterministic per spawn, random-looking per bounce.
    const seedState = (this.bounceSeed + this.bounces * 7919) % 2147483647;
    const r = (seedState / 2147483647) * 2 - 1;
    const dev = (r * this.bounceDeviationDeg * Math.PI) / 180;
    const speed = Math.hypot(vx, vy);
    const ang = Math.atan2(vy, vx) + dev;
    this.scene.matter.body.setVelocity(this.body, {
      x: Math.cos(ang) * speed,
      y: Math.sin(ang) * speed,
    });
    // Nudge clear of the surface so the next sweep starts outside it.
    this.scene.matter.body.setPosition(this.body, {
      x: x + (nx || 0) * (this.radius + 3),
      y: y + (ny || 0) * (this.radius + 3),
    });
    this.prevX = this.body.position.x;
    this.prevY = this.body.position.y;
    this.sprite?.setPosition(this.prevX, this.prevY);
    if (this.hitsOwnerAfterBounce) {
      this.body.ffIgnore = 0;
      this.ownerId = this.ownerId; // owner stays attributed to the shot
      this._hitsOwner = true;
    }
    this.deps.effects?.ring?.(x, y, {
      startScale: 0.2, endScale: 0.9, life: 180, alpha: 0.7, tint: 0xb6f23c,
    });
    this.deps.audio?.play?.('plasma_bounce');
  }

  /** Called by ProjectileSystem when Matter reports this body in a contact. */
  impactFromContacts(contacts) {
    for (const { pair } of contacts) {
      const otherBody = pair.bodyA === this.body ? pair.bodyB : pair.bodyA;
      if (!otherBody) continue;
      // Never detonate on the shooter's own body — the muzzle spawns inside
      // the 52px collider, so this contact is guaranteed on frame 1.
      if (otherBody.ffPlayer === this.ownerId) continue;
      if (otherBody.ffKind === 'projectile') continue;
      // Bullets pass over low props (crates): only heavy rounds stop on them.
      if (otherBody.ffKind === 'prop' && this.bullet) continue;
      // Fighter bodies are created through `matter.add.rectangle` and therefore
      // have no `gameObject`; resolve them by the ffPlayer tag instead.
      const fighter = otherBody.ffPlayer
        ? this.deps.projectiles.getFighters().find((f) => f.playerId === otherBody.ffPlayer)
        : bodyToGameObject(otherBody);
      if (fighter && fighter.isFighter) {
        this.impact(fighter, { x: this.body.position.x, y: this.body.position.y });
        return;
      }
      // Terrain / block / prop contact.
      if (this.explodeOnImpact && this.explosion) {
        this.explode(this.body.position.x, this.body.position.y);
        return;
      }
      this.impact(null, { x: this.body.position.x, y: this.body.position.y });
      return;
    }
  }

  /**
   * Resolve the hit. `target` may be null for walls. Damage always routes
   * through CombatManager, so dedupe/shield rules stay in one place.
   */
  impact(target, point) {
    if (!this.active) return;
    const { x, y } = point;

    /**
     * Cage shell (spec 3.4). Hitting a FIGHTER must deploy the cage around
     * them; without this branch the shell went through the ordinary
     * projectile path, dealt its 5 damage and vanished — the cage never
     * appeared at all.
     */
    if (this.cageShell) {
      this.deps.projectiles.onCageShellImpact?.(this, x, y);
      this.deactivate();
      return;
    }

    if (this.explosion) {
      this.explode(x, y);
      return;
    }

    if (target) {
      const kb = typeof this.knockback === 'number' ? this.knockback : (this.knockback?.x ?? 1);
      const dirFacing = (this.body?.velocity?.x ?? 1) >= 0 ? 1 : -1;
      this.deps.combat.applyDamage(target, {
        sourceId: `${this.weaponId}:${this.body?.id ?? 'x'}`,
        hitId: `${this.weaponId}:${this.body?.id ?? 'x'}:${target.playerId}`,
        attackerId: this.ownerId,
        baseDamage: this.damage,
        knockbackX: kb * (dirFacing >= 0 ? 1 : -1),
        knockbackY: -Math.abs(kb) * 0.2,
        type: this.bullet ? 'bullet' : 'projectile',
        hitPoint: { x, y },
        hitStopMs: this.hitStopMs,
        shakeAmp: this.shakeAmp,
        dedupeClass: 'single',
        once: true,
        owner: this.ownerId,
        point: { x, y },
        direction: { x: dirFacing >= 0 ? 1 : -1, y: -0.2 },
        knockback: Math.abs(kb),
        isSelfDamage: !!this._hitsOwner,
        selfDamageMult: 1,
      });
      this.deps.effects?.impactBurst?.(x, y, { heavy: false, color: 0xffd9a0 });
    } else {
      this.deps.effects?.impactBurst?.(x, y, { heavy: false, color: 0xbfd4d6, small: true });
    }
    this.deactivate();
  }

  /** Radial explosion; friendly fire + self-damage handled by CombatManager. */
  explode(x, y) {
    if (!this.active) return;
    const cfg = this.explosion;
    const projectiles = this.deps.projectiles;
    const fighters = projectiles.getFighters();
    const radius = cfg?.radius ?? 100;
    const baseDamage = cfg?.damage ?? this.damage;
    const knockback = cfg?.knockback ?? 10;
    const falloff = cfg?.falloff ?? 0.55;
    const selfMult = cfg?.selfDamageMult ?? 0.5;

    for (const fighter of fighters) {
      if (fighter.eliminated) continue;
      const dx = fighter.x - x;
      const dy = fighter.y - y;
      const dist = Math.hypot(dx, dy);
      if (dist > radius) continue;
      const t = 1 - dist / radius;
      const dmg = baseDamage * (falloff + (1 - falloff) * t);
      const isSelf = fighter.playerId === this.ownerId;
      this.deps.combat.applyDamage(fighter, {
        sourceId: `bomb:${this.body?.id ?? 'x'}`,
        attackerId: isSelf ? 0 : this.ownerId,
        baseDamage: dmg,
        knockbackX: Math.sign(dx || 1) * knockback * (falloff + (1 - falloff) * t),
        knockbackY: -Math.abs(knockback) * 0.4 * t - 2,
        type: 'explosion',
        isSelfDamage: isSelf,
        selfDamageMult: selfMult,
        hitPoint: { x: fighter.x, y: fighter.y },
        hitStopMs: cfg?.hitStopMs ?? 40,
        shakeAmp: cfg?.shake ?? 8,
        dedupeClass: 'single',
        once: true,
      });
    }

    this.deps.effects?.explosion?.(x, y, radius);
    this.deps.effects?.shake(cfg?.shake ?? 8);
    this.deactivate();
  }

  deactivate() {
    if (!this.active) return;
    this.active = false;
    if (this.body) {
      this.deps.physics.removeBody(this.body);
      this.scene?.matter?.world?.remove?.(this.body);
      this.body = null;
    }
    if (this.sprite) this.sprite.setVisible(false);
    if (this.trail) this.trail.setVisible(false);
    this.hitSomething = true;
    if (!this._released) {
      this._released = true;
      // Defer release until after the current iteration over pooled items.
      this.deps.projectiles?.release?.(this);
    }
  }

  destroy() {
    if (this.body) {
      this.deps.physics?.removeBody(this.body);
      this.scene?.matter?.world?.remove?.(this.body);
      this.body = null;
    }
    this.sprite?.destroy();
    this.trail?.destroy();
    this.sprite = null;
    this.trail = null;
    this.scene = null;
  }
}

export { Phaser };
