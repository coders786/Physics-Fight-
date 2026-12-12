import { FIGHTER_PHYSICS } from '../config/physicsConfig.js';
import { clamp } from '../utils/MathUtils.js';

/**
 * CONTACT MANAGER — what happens when a fighter and a heavy object meet.
 *
 * Spec 2.9 defines four separate rules, and they are easy to confuse, so they
 * live here together with a comment each:
 *
 *   PUSH     A fighter walking into a crate pushes it. The force scale is
 *            `10 / (10 + mass)`, so a crate (4) moves readily, a boulder (45)
 *            barely shifts, and a piano (90) is effectively a wall. A crate must
 *            never be able to move a boulder: that falls out of the ratio.
 *
 *   IMPACT   A fighter struck by a fast heavy body takes
 *            `clamp((relSpeed - 4) * mass * 0.11, 0, 70)` damage. Anything slower
 *            than 4 px/step does nothing, which is why resting under a piano is
 *            safe but being hit by a falling one is not.
 *
 *   COOLDOWN The same body cannot damage the same fighter twice within 350 ms
 *            (21 steps). Without this a boulder rolling over a fighter would
 *            deal damage on every solver iteration.
 *
 *   CRUSH    Overlapping a heavy body deeper than 10 px for 3 consecutive steps
 *            deals 25 dps. This is the "pinned under the piano" state, and it
 *            ejects the fighter sideways rather than leaving them stuck.
 *
 * All HP mutation is delegated to CombatManager.applyDamage(); this manager
 * never touches `fighter.hp` directly.
 */
export class ContactManager {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics, combat, effects, audio }
    this.physics = deps.physics;
    this.combat = deps.combat;

    /** `${bodyId}:${playerId}` -> tick when damage is allowed again. */
    this._pairCooldown = new Map();
    /** `${bodyId}:${playerId}` -> consecutive steps of deep overlap. */
    this._crush = new Map();
    /** bodyId -> {x,y} previous position, for relative speed. */
    this._lastPos = new Map();
    /** bodyId -> velocity captured before the solver ran this step. */
    this._preVel = new Map();
    /** `${bodyId}:${playerId}` -> overlap depth captured before the solver. */
    this._preOverlap = new Map();
    this.tick = 0;
    this.enabled = true;
    this.stats = { impacts: 0, crushTicks: 0, pushes: 0, ejected: 0 };
  }

  init() {
    return this;
  }

  /**
   * Snapshot approach speeds BEFORE the solver runs.
   *
   * A falling boulder is already stopped by the time the solver finishes: its
   * post-step velocity is ~0, so measuring impact speed in onAfterStep reports
   * a harmless nudge instead of a 20 px/step slam. The approach velocity has to
   * be captured on the way in, and the overlap evaluated on the way out.
   */
  capturePreStep(fighters) {
    if (!this.enabled) return;
    this._preVel.clear();
    /**
     * Overlap must ALSO be sampled before the solver: a body arriving on a
     * fighter is pushed clear within the same step, so by onAfterStep the two
     * no longer intersect and the impact would never be registered.
     */
    this._preOverlap.clear();
    const heavies = this._heavyBodies();
    for (const body of heavies) {
      const v = body.velocity ?? { x: 0, y: 0 };
      this._preVel.set(body.id, { x: v.x, y: v.y });
    }
    for (const fighter of fighters ?? []) {
      if (!fighter?.body || fighter.eliminated) continue;
      for (const heavy of heavies) {
        const depth = this._overlapDepth(fighter.body, heavy);
        if (depth > 0) this._preOverlap.set(`${heavy.id}:${fighter.playerId}`, depth);
      }
    }
    this._preVelFighters = fighters;
  }

  /** Called once per fixed step by the scene, after the world steps. */
  update(tick, fighters) {
    if (!this.enabled || !fighters?.length) return;
    this.tick = tick;

    const heavies = this._heavyBodies();
    if (!heavies.length) {
      this._lastPos.clear();
      return;
    }

    for (const fighter of fighters) {
      if (!fighter?.body || fighter.eliminated) continue;
      this._resolveFighter(fighter, heavies);
    }

    this._rememberPositions(heavies);
  }

  /**
   * Every dynamic body heavy enough to matter. Debris and projectiles are
   * excluded: a wood chip should not deal 70 damage because it is fast.
   */
  _heavyBodies() {
    const out = [];
    for (const body of this.physics.dynamicBodies?.() ?? []) {
      if (!body || body.isStatic || body.isSleeping) continue;
      if (body.ffKind !== 'prop' && body.ffKind !== 'heavy') continue;
      if ((body.mass ?? 0) < 3) continue;
      out.push(body);
    }
    return out;
  }

  _resolveFighter(fighter, heavies) {
    const body = fighter.body;
    if (!body) return;

    for (const heavy of heavies) {
      if (heavy === body) continue;
      /**
       * Prefer the pre-solver depth: the solver separates overlapping bodies in
       * the same step, so a post-solver sample reads 0 for an impact that just
       * happened.
       */
      const preKey = `${heavy.id}:${fighter.playerId}`;
      const preDepth = this._preOverlap.get(preKey) ?? 0;
      const overlap = Math.max(this._overlapDepth(body, heavy), preDepth);
      if (overlap <= 0) {
        this._clearCrush(heavy, fighter);
        continue;
      }

      // ---- PUSH ---------------------------------------------------------
      // The flight owns its own velocity: pushing must not steal it.
      if (!fighter.jetActive) this._applyPush(fighter, heavy);

      /**
       * ---- IMPACT -------------------------------------------------------
       *
       * A Jet Arrow rider is travelling at 21 px/step by design, so every prop
       * it passes is a "fast impact". The rider's own weapon already owns that
       * collision (it rams for 24 and bounces off terrain), so contact damage
       * is suppressed for the duration of the flight. Without this the launch
       * was cancelled on step one by the crate the fighter was standing next
       * to, which read as the jet arrow simply not working.
       */
      const relSpeed = this._closingSpeed(fighter, heavy);
      if (!fighter.jetActive && relSpeed > FIGHTER_PHYSICS.IMPACT_MIN_SPEED) {
        this._applyImpact(fighter, heavy, relSpeed);
      }

      // ---- CRUSH --------------------------------------------------------
      if (overlap > FIGHTER_PHYSICS.CRUSH_OVERLAP_PX) {
        this._accumulateCrush(fighter, heavy, overlap);
      } else {
        this._clearCrush(heavy, fighter);
      }
    }
  }

  /**
   * Push force: `factor = 10 / (10 + m)` applied as a velocity change to the
   * prop. The fighter also loses a little speed, so pushing a piano feels like
   * hitting a wall rather than moving through it.
   */
  _applyPush(fighter, heavy) {
    const body = fighter.body;
    const mass = heavy.mass ?? 1;
    const factor = FIGHTER_PHYSICS.PUSH_MASS_REF / (FIGHTER_PHYSICS.PUSH_MASS_REF + mass);

    const dx = body.velocity.x;
    if (Math.abs(dx) < 0.15) return;

    const transfer = dx * factor * 0.5;
    this._nudge(heavy, transfer, 0);
    this.stats.pushes += 1;

    // Newton's third law in reverse: the heavier the prop, the more the fighter
    // is slowed by it.
    const back = -dx * (1 - factor) * 0.25;
    this._nudge(body, back, 0);
  }

  /** Impact damage for a heavy body arriving faster than the minimum speed. */
  _applyImpact(fighter, heavy, relSpeed) {
    const key = this._pairKey(heavy, fighter);
    if ((this._pairCooldown.get(key) ?? -1) > this.tick) return;

    const mass = heavy.mass ?? 1;
    const damage = clamp(
      (relSpeed - FIGHTER_PHYSICS.IMPACT_MIN_SPEED) * mass * FIGHTER_PHYSICS.IMPACT_MASS_SCALE,
      0,
      FIGHTER_PHYSICS.IMPACT_MAX_DAMAGE,
    );
    if (damage <= 0) return;

    this._pairCooldown.set(key, this.tick + FIGHTER_PHYSICS.PAIR_HIT_COOLDOWN_STEPS);
    this.stats.impacts += 1;

    const dirX = Math.sign(heavy.velocity.x) || Math.sign(fighter.x - heavy.position.x) || 1;
    this.combat.applyDamage(fighter, {
      sourceId: `body_${heavy.id}`,
      attackerId: 0,
      baseDamage: damage,
      knockbackX: dirX * damage * 0.35,
      knockbackY: -damage * 0.12,
      hitPoint: { x: fighter.x, y: fighter.y },
      type: 'impact',
    });
    this.$.effects?.debrisPuff?.(fighter.x, fighter.y, 'fx_smoke', 3);
    this.$.effects?.shake?.(0.6);
    this.$.audio?.play?.('hit_heavy');
  }

  /** Deep overlap for CRUSH_STEPS consecutive steps deals 25 dps. */
  _accumulateCrush(fighter, heavy, overlap) {
    void overlap;
    const key = this._pairKey(heavy, fighter);
    const count = (this._crush.get(key) ?? 0) + 1;
    this._crush.set(key, count);
    if (count < FIGHTER_PHYSICS.CRUSH_STEPS) return;

    // 25 dps at 60 steps/s = 0.4167 HP per step.
    const damage = FIGHTER_PHYSICS.CRUSH_DAMAGE_PER_SEC / 60;
    this.stats.crushTicks += 1;
    this.combat.applyDamage(fighter, {
      sourceId: `body_${heavy.id}`,
      attackerId: 0,
      baseDamage: damage,
      knockbackX: 0,
      knockbackY: 0,
      hitPoint: { x: fighter.x, y: fighter.y },
      type: 'crush',
      isSelfDamage: true, // bypasses shields and invulnerability windows
    });

    // Spec 2.9: a crushed fighter is EJECTED, not left stuck inside the body.
    if (this._eject(fighter, heavy)) {
      this.stats.ejected += 1;
      this._crush.delete(key);
    }
  }

  /**
   * Push a crushed fighter out of a heavy body along the shallowest axis.
   * Upward is preferred: ejecting sideways into a wall just re-crushes them.
   * @returns {boolean} true when the fighter actually left the overlap
   */
  _eject(fighter, heavy) {
    const body = fighter.body;
    const dx = fighter.x - heavy.position.x;
    const dy = fighter.y - heavy.position.y;
    const halfW = FIGHTER_PHYSICS.WIDTH / 2 + this._halfWidth(heavy);
    const halfH = FIGHTER_PHYSICS.HEIGHT / 2 + this._halfHeight(heavy);

    const pushUp = halfH - Math.abs(dy);
    const pushSide = halfW - Math.abs(dx);

    if (pushUp > 0 && (pushUp <= pushSide || Math.abs(dy) > halfH * 0.5)) {
      this.scene.matter.body.setPosition(body, { x: fighter.x, y: heavy.position.y - halfH - 1 });
      this._nudge(body, 0, -2.5);
    } else if (pushSide > 0) {
      const sign = Math.sign(dx) || 1;
      this.scene.matter.body.setPosition(body, { x: heavy.position.x + sign * (halfW + 1), y: fighter.y });
      this._nudge(body, sign * 3, -1);
    } else {
      return false;
    }
    return true;
  }

  _clearCrush(heavy, fighter) {
    this._crush.delete(this._pairKey(heavy, fighter));
  }

  /** AABB overlap depth along the shallower axis (px, 0 when not touching). */
  _overlapDepth(bodyA, bodyB) {
    const a = bodyA.bounds;
    const b = bodyB.bounds;
    if (!a || !b) return 0;
    const overlapX = Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x);
    const overlapY = Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y);
    if (overlapX <= 0 || overlapY <= 0) return 0;
    return Math.min(overlapX, overlapY);
  }

  /**
   * Speed of a body RELATIVE TO THE FIGHTER, along the line between them.
   *
   * Measuring the object's own displacement is wrong twice over: the solver
   * jitters a pushed prop by several px per step (a gently shoved crate looked
   * like a 20 px/step missile and dealt max damage), and it ignores the fact
   * that a fighter walking into a crate is closing that gap themselves.
   *
   * Only motion that closes the gap counts, and a prop the fighter is pushing
   * away is closing nothing.
   */
  _closingSpeed(fighter, heavy) {
    /**
     * Use the PRE-STEP velocity when available (see capturePreStep). Falling
     * back to the live velocity only happens for a body that appeared mid-step.
     */
    const pre = this._preVel.get(heavy.id);
    const bodyVel = pre ?? heavy.velocity ?? { x: 0, y: 0 };
    const objVx = bodyVel.x;
    const objVy = bodyVel.y;

    const fVel = fighter.body?.velocity ?? { x: 0, y: 0 };
    const relX = objVx - fVel.x;
    const relY = objVy - fVel.y;

    // Component along the axis between the centres, toward the fighter.
    const dx = fighter.x - heavy.position.x;
    const dy = fighter.y - heavy.position.y;
    const len = Math.hypot(dx, dy) || 1;
    const closing = (relX * dx + relY * dy) / len;
    return Math.max(0, closing);
  }

  _rememberPositions(bodies) {
    this._lastPos.clear();
    for (const body of bodies) this._lastPos.set(body.id, { x: body.position.x, y: body.position.y });
  }

  _pairKey(heavy, fighter) {
    return `${heavy.id}:${fighter.playerId}`;
  }

  _nudge(body, x, y) {
    if (!x && !y) return;
    if (body.isSleeping) {
      this.scene.matter.sleeping?.set?.(body, false);
      body.isSleeping = false;
      body.sleepCounter = 0;
    }
    this.scene.matter.body.setVelocity(body, {
      x: body.velocity.x + x,
      y: body.velocity.y + y,
    });
  }

  _halfWidth(body) {
    return (body.bounds.max.x - body.bounds.min.x) / 2;
  }

  _halfHeight(body) {
    return (body.bounds.max.y - body.bounds.min.y) / 2;
  }

  reset() {
    this._pairCooldown.clear();
    this._crush.clear();
    this._lastPos.clear();
    this._preVel.clear();
    this._preOverlap.clear();
    this.stats = { impacts: 0, crushTicks: 0, pushes: 0, ejected: 0 };
  }

  destroy() {
    this.reset();
    this.scene = null;
    this.$ = null;
  }
}

export default ContactManager;
