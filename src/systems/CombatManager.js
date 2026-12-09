import { WORLD } from '../config/theme.js';
import { MATCH_CONFIG } from '../config/matchConfig.js';
import { clamp } from '../utils/MathUtils.js';

/**
 * COMBAT MANAGER — the only code path allowed to mutate fighter HP.
 *
 * Responsibilities:
 *   - 100 HP per fighter, per round
 *   - damage deduplication (Matter repeats contacts of the same collision many
 *     times while two bodies rest against each other)
 *   - shield damage reduction + self-damage multipliers in one place
 *   - elimination detection on HP <= 0 OR y >= WORLD.KILL_Y
 *   - simultaneous DRAW resolution inside a 2-tick window
 *   - knockout attribution (so Results can show KO counts)
 *
 * Payload schema (mirrors the spec):
 * {
 *   sourceId, attackerId, baseDamage, knockbackX, knockbackY,
 *   type, isSelfDamage, selfDamageMult, hitPoint, hitStopMs, shakeAmp,
 *   dedupeClass: 'continuous' | 'bouncing' | 'single',
 *   once: boolean
 * }
 */
export class CombatManager {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics, fighters, effects, audio, round, showDamageText }
    this.fighters = deps.fighters;
    this.effects = deps.effects;
    this.audio = deps.audio;
    this.round = deps.round;

    /** @type {Map<string, number>} dedupe key -> expiry tick */
    this._dedupe = new Map();
    /** @type {Array<object>} resolved events this tick, flushed to HUD/FX */
    this._pendingEvents = [];
    this.tick = 0;
    this.stats = this._freshStats();
    this._armed = true;
    this._eliminationOrder = [];
    this._drawWindowTick = -1;
    this._firstEliminationTick = -1;
    this._roundResult = null;
    this._damageEnabled = true;
  }

  init() {
    this.tick = 0;
    this.stats = this._freshStats();
    this._armed = true;
    this._dedupe.clear();
    this._pendingEvents.length = 0;
    this._eliminationOrder = [];
    this._drawWindowTick = -1;
    this._firstEliminationTick = -1;
    this._roundResult = null;
    this._damageEnabled = true;
    // Post-step hook: elimination + draw checks always run on fixed ticks.
    this._unsub = this.$.physics.onAfterStep((tick) => this._onTick(tick));
    return this;
  }

  _freshStats() {
    return {
      ticks: 0,
      damageDealt: { 1: 0, 2: 0 },
      hitsLanded: { 1: 0, 2: 0 },
      damagePrevented: 0,
      deduped: 0,
      selfDamage: { 1: 0, 2: 0 },
    };
  }

  /** Round lifecycle: called for each round spawn. */
  resetRound() {
    this.tick = 0;
    this.stats = this._freshStats();
    this._armed = true;
    this._dedupe.clear();
    this._pendingEvents.length = 0;
    this._eliminationOrder = [];
    this._drawWindowTick = -1;
    this._firstEliminationTick = -1;
    this._roundResult = null;
    this._damageEnabled = true;
    for (const fighter of this.fighters) {
      fighter.resetForRound?.();
    }
  }

  /** Combat is only live during the COMBAT round state. */
  setDamageEnabled(enabled) {
    this._damageEnabled = enabled;
  }

  /**
   * Apply damage to a target fighter through the central pipeline.
   * Returns the damage actually applied (0 when deduped, invulnerable or dead).
   */
  applyDamage(targetFighter, payload = {}) {
    if (!targetFighter || targetFighter.eliminated || !this._armed) return 0;
    if (!this._damageEnabled) return 0;

    const targetId = targetFighter.playerId;
    const {
      sourceId = 'unknown',
      attackerId = 0,
      baseDamage = 0,
      knockbackX = 0,
      knockbackY = 0,
      type = 'generic',
      isSelfDamage = false,
      selfDamageMult = 1,
      hitPoint = { x: targetFighter.x, y: targetFighter.y },
      hitStopMs = 0,
      shakeAmp = 0,
      dedupeClass = 'single',
      once = true,
      shieldMult = 0.55,
      knockbackShieldMult = 0.5,
    } = payload;

    // ---- Deduplication ------------------------------------------------
    // Bullets and explosions use `once` (single-use per source). Continuous
    // heavy-body contact and bouncing orbs use a tick-windowed cooldown.
    const key = `${sourceId}:${targetId}`;
    if (once || dedupeClass === 'single') {
      if (this._dedupe.has(`once:${key}`)) {
        this.stats.deduped += 1;
        return 0;
      }
      this._dedupe.set(`once:${key}`, Infinity);
    } else {
      const windowTicks = Math.max(
        1,
        Math.round((MATCH_CONFIG.DEDUPE_MS[dedupeClass] ?? 0) / (1000 / 60)),
      );
      const expiry = this._dedupe.get(key) ?? -1;
      if (this.tick < expiry) {
        this.stats.deduped += 1;
        return 0;
      }
      this._dedupe.set(key, this.tick + windowTicks);
    }

    // ---- Damage math ---------------------------------------------------
    let damage = Math.max(0, Number(baseDamage) || 0);
    let appliedKnockX = Number(knockbackX) || 0;
    let appliedKnockY = Number(knockbackY) || 0;

    if (isSelfDamage) {
      damage *= selfDamageMult;
    } else if (targetFighter.hasShield) {
      this.stats.damagePrevented += damage * (1 - shieldMult);
      damage *= shieldMult;
      appliedKnockX *= knockbackShieldMult;
      appliedKnockY *= knockbackShieldMult;
    }

    if (damage <= 0 && appliedKnockX === 0 && appliedKnockY === 0) return 0;

    const before = targetFighter.hp;
    targetFighter.hp = clamp(targetFighter.hp - damage, 0, targetFighter.maxHp);
    const actual = before - targetFighter.hp;

    // ---- Attribution + presentation ------------------------------------
    const attacker = attackerId ? this.fighters.find((f) => f.playerId === attackerId) : null;
    if (attacker && !isSelfDamage && actual > 0 && attacker !== targetFighter) {
      this.stats.damageDealt[attackerId] = (this.stats.damageDealt[attackerId] || 0) + actual;
      this.stats.hitsLanded[attackerId] = (this.stats.hitsLanded[attackerId] || 0) + 1;
    } else if (isSelfDamage && actual > 0) {
      this.stats.selfDamage[targetId] = (this.stats.selfDamage[targetId] || 0) + actual;
    }

    targetFighter.applyHitReaction?.({
      damage: actual,
      knockbackX: appliedKnockX,
      knockbackY: appliedKnockY,
      hitPoint,
      type,
      attackerId,
      isSelfDamage,
    });

    if (actual > 0 || Math.abs(appliedKnockX) + Math.abs(appliedKnockY) > 0.5) {
      this.effects?.hitSpark?.(hitPoint.x, hitPoint.y, { type, damage: actual, attackerId });
      this.effects?.hitStop?.(hitStopMs);
      if (shakeAmp > 0) this.effects?.shake(shakeAmp);
      this.audio?.play?.(type === 'explosion' ? 'hit_heavy' : 'hit');
      this._pendingEvents.push({
        kind: 'damage',
        targetId,
        attackerId,
        damage: actual,
        hp: targetFighter.hp,
        hitPoint,
        type,
      });
    }

    if (targetFighter.hp <= 0) {
      this.eliminate(targetFighter, {
        cause: 'hp',
        attackerId,
        hitPoint,
        knockbackX: appliedKnockX,
        knockbackY: appliedKnockY,
      });
    }
    return actual;
  }

  /**
   * Mark a fighter eliminated exactly once. `cause` is 'hp' or 'void'.
   * The KO impulse is applied here so ragdolls always tumble the same way.
   */
  eliminate(fighter, { cause = 'hp', attackerId = 0, hitPoint = null, knockbackX = 0, knockbackY = 0 } = {}) {
    if (!fighter || fighter.eliminated) return;
    fighter.eliminated = true;
    fighter.eliminatedTick = this.tick;
    fighter.killedBy = attackerId;
    fighter.hp = 0;
    this._eliminationOrder.push({ playerId: fighter.playerId, tick: this.tick, cause, attackerId });

    const direction = attackerId && attackerId !== fighter.playerId
      ? Math.sign(fighter.x - (this.fighters.find((f) => f.playerId === attackerId)?.x ?? fighter.x)) || 1
      : Math.sign(fighter.body?.velocity?.x ?? 1) || 1;

    fighter.playKO?.({ cause, direction, hitPoint, knockbackX, knockbackY });

    if (cause === 'void') {
      this.effects?.voidPoof?.(fighter.x, WORLD.KILL_Y - 6);
      this.audio?.play?.('ko');
    } else {
      this.effects?.impactBurst?.(fighter.x, fighter.y, { heavy: true });
      this.effects?.hitStop?.(MATCH_CONFIG.KO_HITSTOP_MS);
      this.effects?.shake(10);
      this.audio?.play?.('ko');
    }

    if (this._firstEliminationTick < 0) {
      this._firstEliminationTick = this.tick;
      this._drawWindowTick = this.tick + MATCH_CONFIG.DRAW_WINDOW_TICKS;
      // Give the round manager an immediate heads-up so it can freeze; the
      // final result still waits for the draw window to close.
      this.round?.onFirstElimination?.(fighter.playerId, cause);
    } else {
      this._pendingEvents.push({ kind: 'second_elimination', playerId: fighter.playerId });
    }
  }

  /** Called every fixed physics tick immediately after Matter steps. */
  _onTick(tick) {
    this.tick = tick;
    this.stats.ticks += 1;

    if (!this._armed) return;

    // Continuous void-fall check for both fighters.
    for (const fighter of this.fighters) {
      if (!fighter.eliminated && fighter.isBelowKillPlane?.()) {
        this.eliminate(fighter, { cause: 'void' });
      }
    }

    // Purge expired continuous-dedupe entries opportunistically.
    if (tick % 30 === 0) {
      for (const [key, expiry] of this._dedupe) {
        if (expiry !== Infinity && expiry < tick) this._dedupe.delete(key);
      }
    }

    this._resolveRoundOutcome(tick);
  }

  /**
   * Decide the round result once the draw window has closed.
   * DRAW requires both eliminations inside tick T..T+2.
   */
  _resolveRoundOutcome(tick) {
    if (this._roundResult) return;
    const eliminated = this.fighters.filter((f) => f.eliminated);
    if (eliminated.length === 0) return;
    if (this._drawWindowTick >= 0 && tick <= this._drawWindowTick) return;

    if (eliminated.length === 2) {
      const [first, second] = eliminated.sort((a, b) => a.eliminatedTick - b.eliminatedTick);
      const gap = second.eliminatedTick - first.eliminatedTick;
      this._roundResult = gap <= MATCH_CONFIG.DRAW_WINDOW_TICKS
        ? { outcome: 'draw', first: first.playerId, second: second.playerId, gap }
        : { outcome: 'win', winnerId: first.playerId, loserId: second.playerId, gap };
    } else {
      const loser = eliminated[0];
      const winner = this.fighters.find((f) => f !== loser);
      this._roundResult = { outcome: 'win', winnerId: winner.playerId, loserId: loser.playerId, gap: 0 };
    }

    if (this._roundResult.outcome === 'win') {
      const loser = this.fighters.find((f) => f.playerId === this._roundResult.loserId);
      this._roundResult.cause = loser?._koCause ?? 'hp';
      this.stats.kos = this.stats.kos || { 1: 0, 2: 0 };
      this.stats.kos[this._roundResult.winnerId] = (this.stats.kos[this._roundResult.winnerId] || 0) + 1;
    }

    this._armed = false;
    this.round?.onRoundResolved?.(this._roundResult, this.stats);
  }

  /** Flush queued presentation events (called by ArenaScene after HUD update). */
  drainEvents() {
    const out = this._pendingEvents.slice();
    this._pendingEvents.length = 0;
    return out;
  }

  getRoundResult() {
    return this._roundResult;
  }

  /** Explicit teardown reset between rounds. */
  reset() {
    this._armed = false;
    this._dedupe.clear();
    this._pendingEvents.length = 0;
    this._eliminationOrder.length = 0;
    this._drawWindowTick = -1;
    this._firstEliminationTick = -1;
    this._roundResult = null;
    this.stats = this._freshStats();
    this._damageEnabled = true;
  }

  destroy() {
    this._unsub?.();
    this._unsub = null;
    this.reset();
    this.fighters = null;
    this.effects = null;
    this.audio = null;
    this.round = null;
  }
}
