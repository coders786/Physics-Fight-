/**
 * Bounds intersection used for the rider's terrain test. The Matter bounds are
 * axis-aligned so this is exact enough for "did the arrow touch a tile".
 */
function overlaps(a, b) {
  if (!a || !b) return false;
  return a.min.x < b.max.x && a.max.x > b.min.x && a.min.y < b.max.y && a.max.y > b.min.y;
}


/**
 * JET ARROW (spec 3.4, behaviour `selfPropel`).
 *
 * The weapon IS the projectile: the fighter leaves the ground and flies at
 * 21 px/step for 21 steps (~7 tiles), steering at 20%. On the first solid tile
 * the arrow stops being an arrow: the fighter is bounced BACK at 6 px/step and
 * stumbles for 0.25 s. That is the whole risk/reward: 24 damage on the ram,
 * but missing means being thrown away from your target.
 *
 * The rider is the existing fighter body — no second body is created, so
 * ContactManager, tile collision, the dash i-frame rules and the kill plane all
 * keep working with no special cases.
 */
export class JetArrowSystem {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics, combat, effects, audio, cages }
    /** @type {Map<number, object>} playerId -> flight record */
    this.flights = new Map();
    this.stats = { launched: 0, rams: 0, terrainHits: 0, timeouts: 0 };
    this._seq = 0;
  }

  init() {
    return this;
  }

  setFighters(fighters) {
    this.$.fighters = fighters;
    return this;
  }

  isFlying(playerId) {
    return this.flights.has(playerId);
  }

  /** Launch a fighter. Returns the flight record. */
  launch(fighter, config = {}) {
    if (!fighter || fighter.eliminated) return null;
    // One arrow at a time: re-launching replaces the previous flight.
    this.flights.delete(fighter.playerId);
    this._seq += 1;

    const facing = Math.cos(config.angle ?? 0) >= 0 ? 1 : -1;
    const flight = {
      id: this._seq,
      fighter,
      playerId: fighter.playerId,
      stepsLeft: config.steps ?? 21,
      speed: config.speed ?? 21,
      steerScale: config.steerScale ?? 0.2,
      damage: config.damage ?? 24,
      knockback: config.knockback ?? 12,
      bounceBackSpeed: config.bounceBackSpeed ?? 6,
      stumbleMs: config.stumbleMs ?? 250,
      angle: config.angle ?? 0,
      facing,
      prevX: fighter.x,
      prevY: fighter.y,
      landed: false,
      hitFighters: new Set(),
      launchedTick: this.$.physics?.tick ?? 0,
    };
    this.flights.set(fighter.playerId, flight);
    this.stats.launched += 1;

    /**
     * The rider is a physical projectile for the duration.
     *
     * `ignoreGravity` is the engine-level switch: Matter applies gravity inside
     * `world.step`, which runs AFTER the fighter controller, so merely skipping
     * the gravity modifiers left 0.55 px/step^2 pulling the flight into the
     * floor. The dash has the same need and gets away with it only because it
     * lasts 9 steps.
     */
    fighter.jetActive = true;
    fighter.grounded = false;
    if (fighter.body) fighter.body.ignoreGravity = true;
    fighter._setVelocity(Math.cos(flight.angle) * flight.speed, Math.sin(flight.angle) * flight.speed);
    this.$.effects?.ring?.(fighter.x, fighter.y, {
      startScale: 0.4, endScale: 1.4, life: 240, alpha: 0.8, tint: 0x63e6f2,
    });
    this.$.audio?.play?.('jet_launch');
    this.$.effects?.shake?.(2);
    return flight;
  }

  /** Called once per fixed step, after PhysicsManager's solver. */
  update() {
    if (!this.flights.size) return;
    for (const flight of Array.from(this.flights.values())) {
      const f = flight.fighter;
      if (!f || f.eliminated || !f.body) {
        this._end(flight, 'lost');
        continue;
      }

      /**
       * ---- Terrain contact ends the flight ---------------------------
       *
       * With a grace window: the rider launches from standing ON the deck, so
       * at the moment of launch the fighter's bounds still overlap the ground
       * by design. Checking immediately made every jet arrow bounce off the
       * floor it pushed away from. Two steps is enough for the body to leave
       * the surface; after that any terrain overlap is a real hit.
       */
      const sinceLaunch = (this.$.physics?.tick ?? 0) - flight.launchedTick;
      const touch = sinceLaunch > 2 ? this._terrainContact(f.body) : null;
      if (touch) {
        this.stats.terrainHits += 1;
        this._bounceBack(flight, touch);
        continue;
      }

      /**
       * ---- Wing-vs-body ram ------------------------------------------
       *
       * Swept, not point-tested. The rider moves 21 px per step and a fighter
       * is 52 px wide, so a distance check against the CURRENT position can
       * straddle the target and miss entirely — which is exactly what happened
       * before this was fixed. Test the segment actually travelled.
       */
      const travel = {
        x1: flight.prevX ?? f.x,
        y1: flight.prevY ?? f.y,
        x2: f.x,
        y2: f.y,
      };
      for (const other of this.$._fighters ?? this.$.fighters ?? []) {
        if (!other || other === f || other.eliminated) continue;
        if (flight.hitFighters.has(other.playerId)) continue;
        const dx = other.x - f.x;
        const dy = other.y - f.y;
        const near = Math.hypot(dx, dy) <= 56;
        const swept = this._segmentHitsFighter(travel, other);
        if (!near && !swept) continue;
        flight.hitFighters.add(other.playerId);
        this.stats.rams += 1;
        this.$.combat?.applyDamage(other, {
          sourceId: `jet:${flight.id}`,
          hitId: `jet:${flight.id}:${other.playerId}`,
          attackerId: f.playerId,
          baseDamage: flight.damage,
          knockbackX: Math.sign(dx) || flight.facing,
          knockbackY: -0.25,
          type: 'jet',
          hitPoint: { x: other.x, y: other.y },
          hitStopMs: 26,
          shakeAmp: 4,
          dedupeClass: 'single',
          once: true,
          direction: { x: Math.sign(dx) || flight.facing, y: -0.3 },
          knockback: flight.knockback,
        });
        this.$.effects?.hitSpark?.(other.x, other.y, { type: 'jet', damage: flight.damage, attackerId: f.playerId });
        this.$.effects?.shake?.(5);
        this._end(flight, 'ram');
      }

      // ---- Steering + nudge ------------------------------------------
      if (this.flights.has(flight.playerId)) {
        const intent = f._intent ?? {};
        if (intent.moveY) {
          const v2 = f.body.velocity;
          const up = intent.moveY < 0 ? -1 : 1;
          f._setVelocity(v2.x, v2.y + up * flight.steerScale);
        }
        const velocity = f.body.velocity;
        const speed = Math.hypot(velocity.x, velocity.y);
        if (speed < 0.01 && flight.stepsLeft > 0) {
          // A wall stop without a contact pair: treat as terrain.
          this._bounceBack(flight, { x: f.x, y: f.y, nx: -flight.facing, ny: 0 });
          continue;
        }
        flight.prevX = f.x;
        flight.prevY = f.y;
        flight.stepsLeft -= 1;
        if (flight.stepsLeft <= 0) {
          this.stats.timeouts += 1;
          this._end(flight, 'expired');
        }
      }
    }
  }

  /** Which friendly/terrain body is the rider touching this step? */
  /**
   * Did the segment travelled this step come within a fighter's half-width of
   * that fighter's centre? Cheap segment-to-point distance, no allocation.
   */
  _segmentHitsFighter(seg, other) {
    const cx = other.x;
    const cy = other.y;
    const vx = seg.x2 - seg.x1;
    const vy = seg.y2 - seg.y1;
    const lenSq = vx * vx + vy * vy;
    let t = 0;
    if (lenSq > 0.0001) {
      t = ((cx - seg.x1) * vx + (cy - seg.y1) * vy) / lenSq;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
    }
    const px = seg.x1 + vx * t;
    const py = seg.y1 + vy * t;
    /**
     * Reach must exceed body-contact distance. Two 52 px fighters are ~52 px
     * apart centre-to-centre when their bodies touch, so a smaller reach meant
     * the rider simply PUSHED the opponent across the arena and the ram never
     * fired. 56 px = contact plus a small margin.
     */
    const reach = 56;
    return (px - cx) * (px - cx) + (py - cy) * (py - cy) <= reach * reach;
  }

  /**
   * Is the rider actually obstructed by terrain?
   *
   * A fighter standing on the deck always has bounds overlapping the ground
   * body by a pixel or two — that is what "standing" means. Treating any
   * overlap as a hit made the jet arrow bounce off the floor it launched from.
   * A real obstruction is lateral: the rider's leading edge has entered a body
   * that extends meaningfully past the launch line. Pure floor contact, where
   * the body lies almost entirely below the rider, is ignored while rising.
   */
  _terrainContact(body) {
    const all = this.$.physics?.world?.getAllBodies?.() ?? [];
    const rising = (body.velocity?.y ?? 0) <= 0.5;
    for (const other of all) {
      if (!other || other === body || other.isSensor) continue;
      const kind = other.ffKind;
      if (kind !== 'terrain' && kind !== 'block' && kind !== 'prop' && kind !== 'cage') continue;
      if (!overlaps(body.bounds, other.bounds)) continue;
      /**
       * Floor pass-under: the body starts below the rider's centre. While the
       * rider is level or rising, that is ground underneath, not a wall.
       */
      if (rising && other.bounds.min.y >= body.position.y) continue;
      // Shallow brush with the surface the rider is standing on.
      const b0 = other.bounds;
      const overlapY = Math.min(body.bounds.max.y, b0.max.y) - Math.max(body.bounds.min.y, b0.min.y);
      if (overlapY <= 3 && (other.ffKind === 'terrain')) continue;
      const b = other.bounds;
      const p = body.position;
      const cx = (b.min.x + b.max.x) / 2;
      const cy = (b.min.y + b.max.y) / 2;
      const w = (b.max.x - b.min.x) / 2 || 1;
      const h = (b.max.y - b.min.y) / 2 || 1;
      let nx = 0;
      let ny = 0;
      if (Math.abs((p.x - cx) / w) > Math.abs((p.y - cy) / h)) nx = Math.sign(p.x - cx) || 1;
      else ny = Math.sign(p.y - cy) || -1;
      return { x: p.x, y: p.y, nx, ny, body: other };
    }
    return null;
  }

  /** Bounce the rider back at 6 px/step and stumble them (spec 3.4). */
  _bounceBack(flight, contact) {
    const f = flight.fighter;
    const dir = contact.nx !== 0 ? contact.nx : -flight.facing;
    f._setVelocity(dir * flight.bounceBackSpeed, -Math.abs(flight.bounceBackSpeed) * 0.5);
    f.stumbleSteps = Math.max(f.stumbleSteps ?? 0, Math.round(flight.stumbleMs / (1000 / 60)));
    f.hitStunMs = Math.max(f.hitStunMs ?? 0, flight.stumbleMs);
    this.$.effects?.impactBurst?.(contact.x, contact.y, { heavy: false, color: 0x63e6f2 });
    this.$.audio?.play?.('jet_hit_terrain');
    this.$.effects?.shake?.(3);
    this._end(flight, 'terrain');
  }

  /** Stop being an arrow. */
  _end(flight, reason = 'done') {
    if (flight.fighter?.body) flight.fighter.body.ignoreGravity = false;
    this.flights.delete(flight.playerId);
    const f = flight.fighter;
    if (f) {
      f.jetActive = false;
      if (!f.eliminated) {
        // Keep a little of the momentum so landing reads as a landing.
        const v = f.body?.velocity ?? { x: 0, y: 0 };
        f._setVelocity(v.x * 0.4, v.y * 0.4);
      }
    }
    this.lastEnd = { playerId: flight.playerId, reason, tick: this.$.physics?.tick ?? 0 };
  }

  clear() {
    for (const flight of Array.from(this.flights.values())) {
      flight.fighter && (flight.fighter.jetActive = false);
    }
    this.flights.clear();
  }

  reset() {
    this.clear();
    this.stats = { launched: 0, rams: 0, terrainHits: 0, timeouts: 0 };
  }

  destroy() {
    this.reset();
    this.scene = null;
  }
}
