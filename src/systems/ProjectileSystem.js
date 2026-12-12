import { PHYSICS_CONFIG, FIGHTER_PHYSICS } from '../config/physicsConfig.js';
import { ObjectPool } from '../utils/ObjectPool.js';
import { Projectile } from '../entities/Projectile.js';

/**
 * PROJECTILE SYSTEM — pooled spawn/step/contact-routing for all projectiles.
 *
 * Responsibilities:
 *   - spawn from WeaponBehaviors shot descriptors
 *   - fixed-tick advance (movement is Matter's job; this system reads bodies)
 *   - per-body contact collection from the shared Matter collision stream
 *   - manual gravity for projectiles (this Matter build lacks gravityScale)
 *   - swept ray queries against fighters so bullets never tunnel
 *   - hard cap + oldest-recycle so sustained SMG fire cannot allocate forever
 *
 * Hook: `getFighters()` is injected by ArenaScene, keeping this system decoupled
 * from Fighter ownership.
 */
export class ProjectileSystem {
  /**
   * Cage shells are projectiles, but their impact outcome belongs to the scene
   * (it needs the cage, the status immunity and the victim). Wired by
   * ArenaScene.onCageShellImpact.
   */
  onCageShellImpact = null;

  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics, combat, effects, audio }
    this.physics = deps.physics;
    this.combat = deps.combat;
    this.effects = deps.effects;
    this.audio = deps.audio;
    this.destruction = deps.destruction ?? null;
    this.fighters = [];
    this.gravityY = PHYSICS_CONFIG.GRAVITY_Y;
    this.gravityScale = PHYSICS_CONFIG.GRAVITY_SCALE;

    this.pool = new ObjectPool({
      size: 96,
      create: () => {
        const p = new Projectile(scene, {
          physics: this.physics,
          combat: this.combat,
          effects: this.effects,
          projectiles: this,
        });
        return p.create();
      },
      reset: (p) => {
        p.active = false;
      },
      onDestroy: (p) => p.destroy(),
    });

    /** @type {Map<number, Array>} bodyId -> pending pairs */
    this._contacts = new Map();
    this._pendingReleases = [];
    this._unsubTick = null;
    this._unsubPairs = null;
    this.spawned = 0;
  }

  init() {
    this._unsubTick = this.physics.onAfterStep((tick) => this._fixedUpdate(tick));
    this._unsubPairs = this._subscribeContacts();
    return this;
  }

  setFighters(fighters) {
    this.fighters = fighters;
  }

  getFighters() {
    return this.fighters;
  }

  _subscribeContacts() {
    const world = this.physics.world;
    if (!world) return null;
    this._onCollisionStart = (event) => {
      for (const pair of event.pairs ?? []) {
        this._queueContact(pair);
      }
    };
    this._onCollisionActive = (event) => {
      // A rocket resting on a wall keeps colliding; treat only fresh starts.
      void event;
    };
    world.on('collisionstart', this._onCollisionStart);
    return () => {
      world.off('collisionstart', this._onCollisionStart);
    };
  }

  _queueContact(pair) {
    const a = pair.bodyA;
    const b = pair.bodyB;
    const aProj = a?.ffKind === 'projectile';
    const bProj = b?.ffKind === 'projectile';
    if (!aProj && !bProj) return;
    const projectileBody = aProj ? a : b;
    const id = projectileBody.id;
    if (!this._contacts.has(id)) this._contacts.set(id, []);
    this._contacts.get(id).push({ pair, projectileBody });
    // Safety valve: never let a body id accumulate forever if it was missed.
    if (this._contacts.size > 64) {
      const oldest = this._contacts.keys().next().value;
      this._contacts.delete(oldest);
    }
  }

  /** Pull and clear pending contacts for one projectile body. */
  consumeContacts(projectile) {
    if (!projectile.body) return [];
    const id = projectile.body.id;
    const direct = this._contacts.get(id);
    if (direct) {
      this._contacts.delete(id);
      return direct;
    }
    // Fallback: scan by body identity. Bodies are recreated per spawn, so an
    // id-keyed miss can happen if a pair was queued against a recycled object.
    for (const [key, list] of this._contacts) {
      if (list.length && list[0].projectileBody === projectile.body) {
        this._contacts.delete(key);
        return list;
      }
    }
    return [];
  }

  /** Spawn a projectile from a WeaponBehaviors shot descriptor. */
  spawn(shot) {
    const projectile = this.pool.acquire();
    if (!projectile) {
      // Cap reached: recycle the oldest active projectile.
      const recycled = this.pool.acquireOrRecycle();
      if (!recycled) return null;
      recycled.reset(shot);
      this.spawned += 1;
      return recycled;
    }
    projectile.reset(shot);
    this.spawned += 1;
    return projectile;
  }

  /** Called by Projectile.deactivate -> pool release (deferred one tick). */
  release(projectile) {
    this._pendingReleases.push(projectile);
  }

  /** Swept ray: find the first fighter body between two points. */
  /**
   * @param {object} [projectile] when supplied, dash light-projectile immunity
   *   is applied here (spec 2.7) so every weapon inherits it from one place.
   */
  raycastFighters(x1, y1, x2, y2, ownerId, width = 3, projectile = null) {
    if (this.fighters.length === 0) return null;
    const bodies = this.fighters
      .filter((f) => !f.eliminated && f.body)
      .map((f) => f.body);
    if (!bodies.length) return null;
    const length = Math.hypot(x2 - x1, y2 - y1);
    if (length < 0.001) return null;
    const collisions = this.physics.query.ray(
      bodies,
      { x: x1, y: y1 },
      { x: x2, y: y2 },
      width,
    );
    for (const c of collisions) {
      const body = c.body ?? c.bodyB ?? c.bodyA;
      const fighter = this.fighters.find((f) => f.body === body || f.body?.id === body?.id);
      if (!fighter || fighter.playerId === ownerId) continue;
      /**
       * Dash i-frames (spec 2.7): during the FIRST 6 steps of a dash, LIGHT
       * projectiles pass through. Explosions and heavy bodies still connect —
       * dashing is a dodge, not invulnerability.
       */
      if (projectile && this._ignoredByDash(fighter, projectile)) continue;
      return {
        fighter,
        x: (x1 + x2) / 2,
        y: (y1 + y2) / 2,
      };
    }
    return null;
  }

  /**
   * True when a light projectile should pass through a dashing fighter.
   *
   * Only bullets/plasma (anything flagged `projectile.bullet`) qualify, and only
   * within DASH_LIGHT_IFRAME_STEPS of the dash starting.
   */
  _ignoredByDash(fighter, projectile) {
    if (!projectile.bullet) return false;
    if (!fighter.dashActive) return false;
    const elapsed = this.physics.tick - (fighter.dashStartedTick ?? -Infinity);
    return elapsed < FIGHTER_PHYSICS.DASH_LIGHT_IFRAME_STEPS;
  }

  /**
   * Swept query used once per projectile per tick.
   *
   * Returns the nearest thing hit along the segment: either
   * `{ fighter, x, y }` or `{ body, x, y }` (terrain / block / prop), or null.
   * Fighters are tested first and win ties — gameplay reads better when a
   * fighter standing in front of a crate takes the hit.
   */
  sweep(projectile, x1, y1, x2, y2, width) {
    if (!this.physics.query) return null;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length = Math.hypot(dx, dy);
    if (length < 0.001) return null;

    const fighterHit = this.raycastFighters(
      x1, y1, x2, y2, projectile.ownerId, width, projectile,
    );
    if (fighterHit) return fighterHit;

    // Terrain pass: world bodies minus the projectile itself and its owner.
    const bodies = this.physics.world?.getAllBodies?.() ?? [];
    const isBullet = !!projectile.bullet;
    /**
     * Compound bodies surface as their PARTS in `getAllBodies()`. Resolve every
     * candidate to its parent before reading tags, otherwise a crate's part
     * looks like untagged terrain and light rounds stop dead on it. This is
     * exactly what made the SMG and every bullet weapon silently miss.
     */
    const rootOf = (b) => b?.ffParent ?? (b?.parent && b.parent !== b ? b.parent : b);
    const candidates = bodies.filter((b) => {
      if (!b || b === projectile.body) return false;
      const root = rootOf(b);
      if (root?.ffKind === 'projectile') return false;
      // Light rounds pass over crates/props; heavy rockets smash them.
      if (isBullet && (b.ffKind === 'prop' || root?.ffKind === 'prop')) return false;
      if (projectile.ownerId && (b.ffPlayer === projectile.ownerId || root?.ffPlayer === projectile.ownerId)) return false;
      return true;
    });
    if (!candidates.length) return null;

    const collisions = this.physics.query.ray(candidates, { x: x1, y: y1 }, { x: x2, y: y2 }, width);
    if (!collisions || !collisions.length) return null;
    // `query.ray` is unsorted; pick the collision closest to the start point.
    let best = null;
    let bestDist = Infinity;
    for (const c of collisions) {
      const body = c.body ?? c.bodyB ?? c.bodyA;
      if (!body || body === projectile.body) continue;
      const d = Math.hypot((body.position.x ?? x2) - x1, (body.position.y ?? y2) - y1);
      if (d < bestDist) {
        bestDist = d;
        best = rootOf(body);
      }
    }
    if (!best) return null;
    return { body: best, x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
  }

  _fixedUpdate(tick) {
    const active = this.pool.toArray();
    const dt = PHYSICS_CONFIG.FIXED_STEP_MS;

    for (const projectile of active) {
      if (!projectile.active || !projectile.body) continue;
      const body = projectile.body;

      // Age out the "don't hit my owner" grace window.
      if (body.ffIgnoreTicks > 0) {
        body.ffIgnoreTicks -= 1;
        if (body.ffIgnoreTicks === 0) body.ffIgnore = 0;
      }

      // Manual projectile gravity. Matter applies world gravity as
      // `mass * gravity.y * gravity.scale`, so the same scale must be used
      // here — omitting it multiplies projectile gravity by 1000.
      const gScale = body.ffGravity ?? 0;
      if (gScale > 0.0001 && !body.isSleeping) {
        body.force.y += body.mass * this.gravityY * this.gravityScale * gScale;
      }

      projectile.fixedUpdate(dt);

      // Out-of-bounds guard: clean up anything past the kill plane.
      if (body && (body.position.y > 860 || body.position.x < -260 || body.position.x > 1540)) {
        projectile.deactivate();
      }
    }

    // Flush deferred releases.
    if (this._pendingReleases.length) {
      for (const projectile of this._pendingReleases) {
        this.pool.release(projectile);
      }
      this._pendingReleases.length = 0;
    }

    // Purge stale contact queues (contacts for bodies that vanished).
    if (tick % 120 === 0) {
      for (const id of [...this._contacts.keys()]) {
        if (!this.pool.toArray().some((p) => p.body?.id === id)) this._contacts.delete(id);
      }
    }
  }

  /** Full round teardown: destroy every live projectile body immediately. */
  clear() {
    for (const projectile of this.pool.toArray()) {
      if (projectile.body) {
        this.physics.removeBody(projectile.body);
        this.scene?.matter?.world?.remove?.(projectile.body);
        projectile.body = null;
      }
      projectile.active = false;
      if (projectile.sprite) projectile.sprite.setVisible(false);
      if (projectile.trail) projectile.trail.setVisible(false);
      this.pool.release(projectile);
    }
    this._contacts.clear();
    this._pendingReleases.length = 0;
    /**
     * `fighters` is NOT cleared here. Clearing projectiles is part of starting a
     * round, and the fighter list survives that: wiping it left the projectile
     * system unable to resolve any fighter hit for the whole round, which reads
     * as "bullets pass through people". `destroy()` clears it for real.
     */
  }

  getActiveCount() {
    return this.pool.activeCount;
  }

  reset() {
    this.clear();
    this.spawned = 0;
  }

  destroy() {
    this._unsubTick?.();
    this._unsubPairs?.();
    this._unsubTick = null;
    this._unsubPairs = null;
    this.pool.destroy();
    this.fighters = [];
  }
}
