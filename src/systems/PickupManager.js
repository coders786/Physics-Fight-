import { PICKUP_CONFIG } from '../config/combatConfig.js';
import { Pickup } from '../entities/Pickup.js';

export const PICKUP_TYPES = PICKUP_CONFIG.types;

/**
 * PICKUP MANAGER — shield / overdrive / medkit capsules (spec 3.9).
 *
 * The spawn rule is the whole feature, so it is spelled out:
 *
 *   1. Candidate columns are scored every 58 px across the arena floor.
 *   2. A column is REJECTED if geometry occupies the capsule's space (a
 *      capsule is 36x24 and must have clear air for 24 px above the ground),
 *      if the ground is a void (no floor within the column), or if either
 *      fighter is standing within 80 px of the landing point.
 *   3. Of the survivors, the one whose distance to the farther fighter is
 *      SMALLEST wins — i.e. the most equidistant column, the fairest race.
 *
 * Descent: the capsule falls 1.6 px/step with a 6 px sway, waits 8 s on the
 * floor, then blinks out over 1.5 s.
 */
export class PickupManager {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics, effects, audio, status, fighters, terrain }
    this.timerMs = 0;
    this.pendingDrop = null;
    /** @type {Array<Pickup>} visually descending/landed capsules */
    this.activePickups = [];
    this.spawned = 0;
    this.collected = [];
    this.lastLanding = null;
    this.rngSeed = 0x9a1c7e;
    this._seq = 0;
    this._candidateLog = [];
  }

  init() {
    this.timerMs = 0;
    this.pendingDrop = null;
    return this;
  }

  /** Called by RoundManager when COMBAT begins. */
  scheduleNextRound(arenaDef = null) {
    this.arenaDef = arenaDef ?? this.arenaDef ?? null;
    this.timerMs = PICKUP_CONFIG.FIRST_DROP_MS;
    this.pendingDrop = null;
    // Types cycle so a long round never repeats the same capsule twice in a row.
    this._typeOrder = ['shield', 'overdrive', 'medkit'];
    this._typeIndex = 0;
  }

  /* ------------------------------------------------------------------ */
  /*  Spawn rule                                                         */
  /* ------------------------------------------------------------------ */

  /**
   * Ground surface Y at a column, or null when it is a void (spec 3.9).
   *
   * This must be the LOWEST reachable surface, not the highest one. Taking the
   * highest hit a ceiling or an overhang instead of the floor, which dropped
   * capsules in mid-air. Anything above the fighter's head is not ground.
   */
  groundAt(x) {
    const bodies = this.$.physics?.world?.getAllBodies?.() ?? [];
    let best = null;
    for (const body of bodies) {
      if (!body || (body.ffKind !== 'terrain' && body.ffKind !== 'block' && body.ffKind !== 'prop')) continue;
      const b = body.bounds;
      if (!b) continue;
      if (x < b.min.x || x > b.max.x) continue;
      // Only surfaces inside the playfield count; ignore anything off-screen.
      if (b.min.y < 0 || b.min.y > 720) continue;
      if (best == null || b.min.y > best) best = b.min.y;
    }
    return best;
  }

  /** True when a 36x24 capsule at (x, groundY) is inside geometry. */
  isBlocked(x, groundY) {
    const hw = PICKUP_CONFIG.WIDTH_PX / 2;
    const hh = PICKUP_CONFIG.HEIGHT_PX / 2;
    const left = x - hw;
    const right = x + hw;
    const top = groundY - PICKUP_CONFIG.HEIGHT_PX - 2;
    const bottom = groundY - 2;
    const bodies = this.$.physics?.world?.getAllBodies?.() ?? [];
    for (const body of bodies) {
      if (!body) continue;
      if (body.ffKind !== 'terrain' && body.ffKind !== 'block' && body.ffKind !== 'prop') continue;
      const b = body.bounds;
      if (!b) continue;
      // A body that merely forms the floor at `groundY` does not block.
      if (b.max.y <= top || b.min.y >= bottom) continue;
      if (b.max.x <= left || b.min.x >= right) continue;
      if (Math.abs(b.min.y - groundY) < 3) continue; // the floor itself
      return true;
    }
    return false;
  }

  /**
   * Score every column and return the chosen landing, or null when no column
   * is legal. Exposed so the acceptance test can inspect the candidate list.
   */
  findLanding(fighters = []) {
    const positions = fighters.filter((f) => f && !f.eliminated);
    const candidates = [];
    const bodies = this.$.physics?.world?.getAllBodies?.() ?? [];
    const minX = 40;
    const maxX = 1240;
    for (let x = minX; x <= maxX; x += 58) {
      const groundY = this.groundAt(x);
      if (groundY == null) continue;
      const blocked = this.isBlocked(x, groundY);
      const nearest = positions.reduce((m, f) => Math.min(m, Math.hypot(f.x - x, f.y - (groundY - 12))), Infinity);
      let fair = blocked ? 0 : nearest;
      if (!blocked && positions.length) {
        // Most equidistant: minimise |d1 - d2|, then prefer the smaller max.
        const ds = positions.map((f) => Math.hypot(f.x - x, f.y - (groundY - 12)));
        const maxD = Math.max(...ds);
        const spread = Math.max(...ds) - Math.min(...ds);
        fair = spread * 1000 + maxD;
      }
      candidates.push({
        x,
        groundY,
        blocked,
        nearest,
        score: fair,
        legal: !blocked && nearest >= PICKUP_CONFIG.MIN_DISTANCE_FROM_FIGHTER_PX,
      });
      void bodies;
    }
    // Sort legal candidates by fairness score, then by closeness to the middle.
    const legal = candidates.filter((c) => c.legal);
    legal.sort((a, b) => a.score - b.score || Math.abs(a.x - 640) - Math.abs(b.x - 640));
    this._candidateLog = candidates;
    return legal[0] ?? null;
  }

  nextType() {
    const order = this._typeOrder ?? ['shield', 'overdrive', 'medkit'];
    const type = order[(this._typeIndex ?? 0) % order.length];
    this._typeIndex = ((this._typeIndex ?? 0) + 1) % order.length;
    return type;
  }

  /** Spawn a capsule immediately (also used by dev keys and tests). */
  spawnAt(x, groundY, type = null) {
    const kind = type ?? this.nextType();
    if (this.activePickups.length >= PICKUP_CONFIG.MAX_ACTIVE) return null;
    const pickup = new Pickup(this.scene, this.$);
    pickup.create();
    const startY = groundY - 260;
    pickup.reset({
      type: kind,
      x,
      y: startY,
      // The Pickup entity owns collect(); we take the callback so status can
      // apply the effect through StatusManager in one place.
      onCollect: (p, fighter) => this._onCollect(p, fighter),
    });
    pickup.capsule = {
      groundY,
      baseX: x,
      phase: 0,
      landed: false,
      lingerMs: PICKUP_CONFIG.LINGER_MS,
      blinkMs: PICKUP_CONFIG.BLINK_MS,
      type: kind,
    };
    // Present the right colour/label.
    const def = PICKUP_TYPES[kind];
    if (def) pickup.sprite?.setTint?.(def.colour);
    pickup.lifeMs = 60000; // descent + linger is managed here, not by ageMs
    this.activePickups.push(pickup);
    this.spawned += 1;
    this.lastLanding = { x, groundY, type: kind };
    /**
     * Unique per capsule. Identity must not be derived from position: two
     * medkits landing on the same column produced the same dedupe key, and the
     * second one healed for zero.
     */
    this._seq += 1;
    pickup.serial = this._seq;
    this.$.effects?.ring?.(x, startY, { startScale: 0.2, endScale: 0.8, life: 260, alpha: 0.5, tint: def?.colour });
    return pickup;
  }

  /** Ascending pickups descend; landed ones linger then blink out. */
  updateDescent(dt) {
    const stepMs = 1000 / 60;
    for (const pickup of this.activePickups.slice()) {
      const cap = pickup.capsule;
      if (!cap) continue;
      const body = pickup.body;
      if (!cap.landed) {
        // 1.6 px/step with a 6 px sway: both are applied to the sensor body so
        // collection happens exactly where the capsule is drawn.
        const steps = dt / stepMs;
        const nextY = Math.min(cap.groundY - PICKUP_CONFIG.HEIGHT_PX / 2 - 2, pickup.body.position.y + PICKUP_CONFIG.DESCENT_SPEED * steps);
        cap.phase += dt * 0.004;
        const sway = Math.sin(cap.phase) * PICKUP_CONFIG.SWAY_PX;
        this.scene.matter.body.setPosition(body, { x: cap.baseX + sway, y: nextY });
        pickup.bobBaseY = nextY;
        if (nextY >= cap.groundY - PICKUP_CONFIG.HEIGHT_PX / 2 - 2.01) {
          cap.landed = true;
          this.$.effects?.debrisPuff?.(cap.baseX, cap.groundY - 6, { tint: 0x8fe3d8, count: 4 });
          this.$.audio?.play?.('pickup_land');
        }
      } else {
        cap.lingerMs -= dt;
        if (cap.lingerMs <= 0) {
          cap.blinkMs -= dt;
          const blink = Math.sin(cap.blinkMs * 0.05) > 0;
          pickup.sprite?.setAlpha(blink ? 1 : 0.15);
          pickup.glow?.setAlpha(blink ? 0.4 : 0.05);
          if (cap.blinkMs <= 0) {
            pickup.expire();
            this.activePickups = this.activePickups.filter((p) => p !== pickup);
            pickup.destroy();
          }
        }
      }
    }
  }

  /** Collection: pickups go to whoever touches first. Never assigned. */
  _onCollect(pickup, fighter) {
    if (!fighter) return;
    const kind = pickup.capsule?.type ?? pickup.type;
    const status = this.$.status;
    if (kind === 'shield') status?.apply(fighter, 'shielded');
    else if (kind === 'overdrive') {
      status?.apply(fighter, 'overdrive');
      // Immediate payoff: the dash becomes available again right away.
      fighter.dashCooldownSteps = Math.min(fighter.dashCooldownSteps ?? 0, 0);
      fighter.dashReady = true;
    } else if (kind === 'medkit') {
      // Healing is HP, so it routes through CombatManager like any other change.
      this.$.combat?.applyDamage(fighter, {
        sourceId: `medkit:${pickup.serial ?? this._seq}`,
        attackerId: 0,
        baseDamage: -(PICKUP_TYPES.medkit.heal ?? 30),
        type: 'heal',
        knockbackX: 0,
        knockbackY: 0,
        hitPoint: { x: fighter.x, y: fighter.y },
        dedupeClass: 'single',
        once: true,
        silent: true,
        bypassShield: true,
      });
    }
    this.collected.push({ playerId: fighter.playerId, type: kind, tick: this.$.physics?.tick ?? 0 });
    this.$.effects?.ring?.(pickup.sprite?.x ?? fighter.x, pickup.sprite?.y ?? fighter.y, {
      startScale: 0.3, endScale: 1.2, life: 260, alpha: 0.8,
      tint: PICKUP_TYPES[kind]?.colour,
    });
    this.$.audio?.play?.('pickup_get');
    this.$.effects?.flash?.(0.06, 90);
  }

  /**
   * Called once per fixed tick from ArenaScene. The drop timer only runs
   * during COMBAT; descent runs whenever a capsule exists.
   */
  update(dt, { combatActive = false, fighters = [] } = {}) {
    this.updateDescent(dt);
    if (!combatActive) return;

    // Touch collection is distance-based against the capsule body so it works
    // even while the capsule is still descending.
    for (const pickup of this.activePickups.slice()) {
      if (!pickup.active || pickup.collected) continue;
      const px = pickup.body?.position.x ?? pickup.sprite?.x ?? 0;
      const py = pickup.body?.position.y ?? pickup.sprite?.y ?? 0;
      for (const fighter of fighters) {
        if (!fighter || fighter.eliminated) continue;
        if (Math.hypot(fighter.x - px, fighter.y - py) > 34) continue;
        pickup.collect(fighter);
        this.activePickups = this.activePickups.filter((p) => p !== pickup);
        break;
      }
    }

    if (this.activePickups.length >= PICKUP_CONFIG.MAX_ACTIVE) return;
    if (this.timerMs > 0) {
      this.timerMs -= dt;
      if (this.timerMs > 0) return;
      this.pendingDrop = { at: (this.$.physics?.tick ?? 0) };
    }
    if (!this.pendingDrop) return;

    const landing = this.findLanding(fighters);
    this.pendingDrop = null;
    if (!landing) {
      // No legal column this attempt; try again shortly rather than spawning
      // inside geometry or over a void (spec 3.9).
      this.timerMs = 1500;
      return;
    }
    const type = this.nextType();
    const pickup = this.spawnAt(landing.x, landing.groundY, type);
    if (pickup) {
      this.timerMs = PICKUP_CONFIG.INTERVAL_MIN_MS
        + Math.random() * (PICKUP_CONFIG.INTERVAL_MAX_MS - PICKUP_CONFIG.INTERVAL_MIN_MS);
    }
  }

  remaining() {
    return this.activePickups.length;
  }

  reset() {
    for (const pickup of this.activePickups) pickup.destroy();
    this.activePickups = [];
    this.timerMs = 0;
    this.pendingDrop = null;
    this.spawned = 0;
    this.collected = [];
    this.lastLanding = null;
    this._candidateLog = [];
    this._typeIndex = 0;
  }

  destroy() {
    this.reset();
    this._onSpawn = null;
    this.scene = null;
  }
}
