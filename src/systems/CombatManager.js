import { WORLD } from '../config/theme.js';
import { MATCH_CONFIG } from '../config/matchConfig.js';
import { clamp } from '../utils/MathUtils.js';
import { FIGHTER_PHYSICS } from '../config/physicsConfig.js';
import { DAMAGE_CONFIG } from '../config/combatConfig.js';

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
 * DAMAGE PIPELINE (spec 3.6)
 *
 *   applyDamage({ target, amount, kind, owner, sourceId, hitId, point,
 *                 direction, knockback })
 *
 * is the single entry point. Calls are QUEUED and flushed once per fixed step
 * in submission order, which guarantees:
 *
 *   - one hitId applies exactly once, even if two systems report it
 *   - sustained sources (burn, flame, beam ticks) carry their own hitId per
 *     tick and never depend on frame timing
 *   - a rocket that kills both fighters on the same step resolves as a DRAW,
 *     because both eliminations land inside the same flush
 *   - all HP changes for a step happen together, so the HUD never shows a
 *     half-applied blast
 *
 * Modifier order (never negotiable):
 *
 *   self-damage scale -> Shield status multiplier -> clamp(0, 100)
 *
 * so a shielded fighter takes half from the shooter's own blast as well.
 *
 * Payload schema (the modern fields are listed first; legacy aliases are kept
 * because ContactManager and Projectile already emit them):
 * {
 *   target, amount|baseDamage, kind|type, owner|attackerId,
 *   sourceId, hitId, point|hitPoint, direction|knockback,
 *   isSelfDamage, selfDamageMult, knockbackX, knockbackY,
 *   dedupeClass: 'continuous' | 'bouncing' | 'single',
 *   once, silent, bypassShield, heal
 * }
 */
const DEDUPE_FALLBACK_MS = 90;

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
    /** @type {Array<object>} damage requests awaiting the next flush */
    this._queue = [];
    /** @type {Map<number, Array<object>>} playerId -> 4 s damage log */
    this._damageLog = new Map();
    this._inStep = false;
    this._flushing = false;
    /** StatusManager, injected by ArenaScene after construction. */
    this.status = null;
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
    // Mark the step as in-flight so damage submitted inside it is deferred to
    // the single post-step flush instead of applying mid-solver.
    this._unsubStep = this.$.physics.onStep(() => {
      this._inStep = true;
    });
    // Post-step hook: flush, elimination + draw checks always run on fixed ticks.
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
    this._queue.length = 0;
    this._damageLog.clear();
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
   * THE damage entry point (spec 3.6). Enqueues a hit; the queue is flushed
   * once per fixed step. Returns the damage that WOULD apply for immediate
   * feedback callers (0 when the hit is deduped or invalid), but the HP write
   * happens at flush time.
   */
  applyDamage(targetFighter, payload = {}) {
    if (!targetFighter || targetFighter.eliminated || !this._armed) return 0;
    if (!this._damageEnabled && !payload.force) return 0;

    const request = this._normaliseRequest(targetFighter, payload);
    if (!request) return 0;

    // Dedupe happens at ENQUEUE time: a hitId can only enter the queue once.
    if (!this._claimHit(request)) return 0;

    this._queue.push(request);
    // Flush after the current call stack unwinds only when no step is running;
    // inside a step the onAfterStep hook owns the flush so all hits in a step
    // land together.
    if (!this._inStep) this.flushDamage();
    return request.amount * request.modifier;
  }

  _normaliseRequest(targetFighter, payload) {
    const p = payload ?? {};
    const amount = Number(p.amount ?? p.baseDamage ?? 0) || 0;
    const kind = p.kind ?? p.type ?? 'generic';
    const owner = p.owner ?? p.attackerId ?? 0;
    const targetId = targetFighter.playerId;

    // ---- Dedupe key ---------------------------------------------------
    const sourceId = p.sourceId ?? `${kind}:${owner || 'world'}`;
    const hitId = p.hitId ?? null;
    // The identity of a hit is its explicit hitId, or the pair of source and
    // target for single-use sources.
    const key = hitId != null ? `hit:${hitId}` : `${sourceId}:${targetId}`;

    // ---- Modifier chain (order is fixed by spec 3.6) -------------------
    let modifier = 1;
    const isSelfDamage = !!p.isSelfDamage || (owner === targetId && kind !== 'heal');
    if (isSelfDamage && !p.bypassSelfScale) modifier *= p.selfDamageMult ?? 0.6;
    const shielded = !!targetFighter.hasShield && p.bypassShield !== true;
    if (shielded && !isSelfDamage) modifier *= this.status?.damageMultiplier(targetFighter) ?? 0.5;

    // ---- Knockback -----------------------------------------------------
    let knockX = Number(p.knockbackX ?? 0) || 0;
    let knockY = Number(p.knockbackY ?? 0) || 0;
    if (p.direction && typeof p.direction === 'object') {
      knockX = (Number(p.direction.x) || 0) * (Number(p.knockback ?? Math.abs(p.direction.x)) || 0);
      knockY = (Number(p.direction.y) || 0) * (Number(p.knockback ?? Math.abs(p.direction.y)) || 0);
    } else if (typeof p.knockback === 'number' && !knockX && !knockY) {
      knockX = p.knockback;
    }
    if (shielded && !isSelfDamage) knockX *= this.status?.knockbackMultiplier(targetFighter) ?? 0.5;
    if (shielded && !isSelfDamage) knockY *= this.status?.knockbackMultiplier(targetFighter) ?? 0.5;

    return {
      target: targetFighter,
      targetId,
      amount,
      kind,
      owner,
      sourceId,
      key,
      hitId,
      once: p.once ?? (p.dedupeClass !== 'continuous' && p.dedupeClass !== 'bouncing'),
      dedupeClass: p.dedupeClass ?? 'single',
      selfRateLimited: kind === 'impact' || kind === 'crush',
      isSelfDamage,
      modifier,
      knockX,
      knockY,
      hitPoint: p.point ?? p.hitPoint ?? { x: targetFighter.x, y: targetFighter.y },
      hitStopMs: p.hitStopMs ?? 0,
      shakeAmp: p.shakeAmp ?? 0,
      silent: !!p.silent,
      noKnockback: !!p.noKnockback || kind === 'burn',
      heal: kind === 'heal' || amount < 0,
    };
  }

  /** Register a hit key so it can never enter the queue twice. */
  _claimHit(request) {
    const { key, selfRateLimited, once, dedupeClass, targetId } = request;
    // Impact/crush are rate-limited by ContactManager's own per-pair cooldown.
    if (selfRateLimited) return true;
    if (once) {
      if (this._dedupe.has(`once:${key}`)) {
        this.stats.deduped += 1;
        return false;
      }
      this._dedupe.set(`once:${key}`, Infinity);
      return true;
    }
    const windowTicks = Math.max(
      1,
      Math.round((MATCH_CONFIG.DEDUPE_MS[dedupeClass] ?? DEDUPE_FALLBACK_MS) / (1000 / 60)),
    );
    if (this.tick < windowTicks && this._dedupe.get(key) === Infinity) {
      // A continuous source that reused a single-use key: still one hit.
      this.stats.deduped += 1;
      return false;
    }
    const expiry = this._dedupe.get(key) ?? -1;
    if (this.tick < expiry) {
      this.stats.deduped += 1;
      return false;
    }
    this._dedupe.set(key, this.tick + windowTicks);
    void targetId;
    return true;
  }

  /**
   * Apply everything queued, in order. Called once per fixed step by the
   * onAfterStep hook, and synchronously when combat is driven outside a step
   * (tests, dev tools).
   */
  flushDamage() {
    if (this._flushing) return 0;
    if (!this._queue.length) return 0;
    this._flushing = true;
    let applied = 0;
    const batch = this._queue;
    this._queue = [];
    for (const request of batch) {
      applied += this._resolveDamage(request);
    }
    this._flushing = false;
    // Eliminations resolve AFTER the whole batch, so a blast that kills both
    // fighters produces one draw window rather than two sequential KOs.
    for (const request of batch) {
      const target = request.target;
      if (target && target.hp <= 0 && !target.eliminated) {
        this.eliminate(target, {
          cause: 'hp',
          attackerId: request.owner,
          hitPoint: request.hitPoint,
          knockbackX: request.knockX,
          knockbackY: request.knockY,
        });
      }
    }
    return applied;
  }

  /** One resolved hit. This is the ONLY place fighter.hp is written. */
  _resolveDamage(req) {
    const target = req.target;
    if (!target || target.eliminated) return 0;

    const raw = req.amount * req.modifier;
    const before = target.hp;
    if (req.heal) {
      target.hp = clamp(target.hp + Math.abs(raw), 0, target.maxHp);
      const healed = target.hp - before;
      if (healed !== 0) {
        this._log(target, { sourceId: req.sourceId, kind: req.kind, amount: -healed, owner: 0, tick: this.tick });
        this._pendingEvents.push({ kind: 'heal', targetId: req.targetId, amount: healed, hp: target.hp });
      }
      return 0;
    }

    target.hp = clamp(target.hp - raw, 0, target.maxHp);
    const actual = before - target.hp;

    const attacker = req.owner ? this.fighters.find((f) => f.playerId === req.owner) : null;
    if (attacker && !req.isSelfDamage && actual > 0 && attacker !== target) {
      this.stats.damageDealt[req.owner] = (this.stats.damageDealt[req.owner] || 0) + actual;
      this.stats.hitsLanded[req.owner] = (this.stats.hitsLanded[req.owner] || 0) + 1;
    } else if (req.isSelfDamage && actual > 0) {
      this.stats.selfDamage[req.targetId] = (this.stats.selfDamage[req.targetId] || 0) + actual;
    }
    this._log(target, {
      sourceId: req.sourceId,
      kind: req.kind,
      amount: actual,
      owner: req.isSelfDamage ? req.targetId : req.owner,
      self: req.isSelfDamage,
      tick: this.tick,
    });

    // ---- Launch composition (spec 2.8) --------------------------------
    let launch = null;
    const hasDirectionalHit = !req.isSelfDamage && !req.noKnockback
      && (req.knockX !== 0 || req.knockY !== 0);
    if (hasDirectionalHit) {
      const victimVel = target.body?.velocity ?? { x: 0, y: 0 };
      const intent = target.$.input?.getIntent?.(req.targetId) ?? {};
      launch = this.composeKnockback({
        base: Math.hypot(req.knockX, req.knockY),
        dirX: Math.sign(req.knockX) || 1,
        dirY: Math.sign(req.knockY),
        hp: before,
        maxHp: target.maxHp,
        victimVel,
        di: { x: intent.moveX ?? 0, y: intent.moveY ?? 0 },
      });
      target._knockDirX = Math.sign(req.knockX) || 1;
    } else if (!req.isSelfDamage && (req.knockX !== 0 || req.knockY !== 0)) {
      // Burn ticks and crush nudges: small direct impulse, no tumble.
      target.applyRecoil?.({ x: req.knockX, y: req.knockY });
    }

    target.applyHitReaction?.({
      damage: actual,
      knockbackX: req.knockX,
      knockbackY: req.knockY,
      hitPoint: req.hitPoint,
      type: req.kind,
      attackerId: req.owner,
      isSelfDamage: req.isSelfDamage,
      launch,
      silent: req.silent,
    });

    if (!req.silent && (actual > 0 || Math.abs(req.knockX) + Math.abs(req.knockY) > 0.5)) {
      this.effects?.hitSpark?.(req.hitPoint.x, req.hitPoint.y, { type: req.kind, damage: actual, attackerId: req.owner });
      this.effects?.hitStop?.(req.hitStopMs);
      if (req.shakeAmp > 0) this.effects?.shake(req.shakeAmp);
      this.audio?.play?.(req.kind === 'explosion' ? 'hit_heavy' : 'hit');
      this._pendingEvents.push({
        kind: 'damage',
        targetId: req.targetId,
        attackerId: req.owner,
        damage: actual,
        hp: target.hp,
        hitPoint: req.hitPoint,
        type: req.kind,
      });
    }
    return actual;
  }

  /** Per-fighter 4 s damage log, newest last. Used by Results + dev overlay. */
  _log(target, entry) {
    const id = target.playerId;
    let log = this._damageLog.get(id);
    if (!log) {
      log = [];
      this._damageLog.set(id, log);
    }
    log.push(entry);
    const cutoff = this.tick - Math.round(DAMAGE_CONFIG.LOG_WINDOW_MS / (1000 / 60));
    while (log.length && log[0].tick < cutoff) log.shift();
  }

  /** Read the live log (spec 3.6: 4 s window, per fighter). */
  damageLog(playerId) {
    const log = this._damageLog.get(playerId) ?? [];
    const cutoff = this.tick - Math.round(DAMAGE_CONFIG.LOG_WINDOW_MS / (1000 / 60));
    return log.filter((e) => e.tick >= cutoff);
  }

  /** Total damage per source for the last 4 s, for the dev overlay. */
  damageSummary(playerId) {
    const out = new Map();
    for (const entry of this.damageLog(playerId)) {
      out.set(entry.sourceId, (out.get(entry.sourceId) ?? 0) + entry.amount);
    }
    return out;
  }

  /**
   * Compose a knockback velocity from a base magnitude (spec 2.8).
   *
   * The formula is deliberately one function so all four rules are testable in
   * isolation:
   *
   *   1. Low HP launches further:  base * (1 + 0.6 * (100 - hp) / 100)
   *   2. Direction is 80% along the hit, 20% straight up.
   *   3. New velocity is `current * 0.35 + knockback`, so being launched does
   *      not simply overwrite momentum — running into a hit collides with it.
   *   4. Whichever way the victim holds the stick rotates the launch by up to
   *      12 degrees (DI), shortening or lengthening the launch.
   *
   * @param {object} opts
   * @param {number} opts.base          base knockback magnitude, px/step
   * @param {number} opts.dirX          -1 or 1, direction of the hit
   * @param {number} [opts.dirY]        optional vertical component of the hit
   * @param {number} opts.hp            victim HP before damage
   * @param {number} [opts.maxHp]       victim max HP
   * @param {object} [opts.victimVel]   victim velocity before the hit
   * @param {{x:number,y:number}} [opts.di] directional influence input (-1..1)
   * @returns {{x:number, y:number, magnitude:number, tumble:boolean, stumble:boolean}}
   */
  composeKnockback({
    base = 0,
    dirX = 1,
    dirY = 0,
    hp = 100,
    maxHp = 100,
    victimVel = { x: 0, y: 0 },
    di = { x: 0, y: 0 },
  } = {}) {
    const P = FIGHTER_PHYSICS;

    // ---- 1. HP scaling -------------------------------------------------
    const hpFraction = clamp(hp / Math.max(1, maxHp), 0, 1);
    const scaled = Math.max(0, base) * (1 + P.KNOCKBACK_HP_SCALE * (1 - hpFraction));

    // ---- 2. 80% along the hit, 20% up ----------------------------------
    const signX = Math.sign(dirX) || 1;
    let kx = scaled * 0.8 * signX;
    let ky = -scaled * 0.2; // up is negative Y
    // A downward hit (spike) keeps its angle instead of being lifted.
    if (dirY > 0) {
      kx = scaled * 0.2 * signX;
      ky = scaled * 0.8;
    }

    // ---- 3. DI: holding into/away from the launch bends it up to 12 deg --
    // Holding TOWARD the attacker (against the launch) bends the arc more
    // upward and shortens horizontal travel; holding WITH the launch flattens
    // it and carries further. Either way a held direction changes the launch.
    const diLen = Math.hypot(di.x, di.y);
    if (diLen > 0.1) {
      const maxRad = (P.KNOCKBACK_DI_DEG * Math.PI) / 180;
      const angle = Math.atan2(ky, kx);
      // di.x is -1..1 in world space; +1 means holding right.
      // Holding against the launch rotates the vector UP (negative Y).
      const against = -di.x * signX; // +1 when holding into the hit
      const length = Math.hypot(kx, ky);
      /**
       * DI rotates the launch vector toward or away from vertical.
       *
       * The knockback vector points right-and-up, so its angle is in the
       * (-90deg, 0) quadrant: rotating it by a POSITIVE angle moves it toward
       * horizontal (longer reach), a NEGATIVE angle steepens it (shorter reach).
       * Holding into the hit must shorten the launch, i.e. steepen it.
       */
      const bend = -against * maxRad;
      const a = angle + bend;
      kx = Math.cos(a) * length;
      ky = Math.sin(a) * length;
    }

    // ---- 4. Compose with existing momentum -----------------------------
    const vx = (victimVel.x ?? 0) * P.KNOCKBACK_COMPOSE + kx;
    const vy = (victimVel.y ?? 0) * P.KNOCKBACK_COMPOSE + ky;

    /**
     * Tumble/stumble threshold is judged on the INCOMING base magnitude, not on
     * the 80/20 split. A `base` of 10 with the split produces an 8-px vector;
     * classifying on 8 would call a 10 px/step knockback a stumble.
     */
    const magnitude = Math.max(0, base);
    return {
      x: vx,
      y: vy,
      magnitude,
      // Above the threshold the victim TUMBLES, between the two it stumbles.
      tumble: magnitude > P.TUMBLE_THRESHOLD,
      stumble: magnitude >= P.STUMBLE_MIN && magnitude <= P.STUMBLE_MAX,
    };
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

    // Everything submitted during the step lands here, in order, together.
    this._inStep = false;
    this.flushDamage();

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
    this._queue.length = 0;
    this._damageLog.clear();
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
    this._unsubStep?.();
    this._unsubStep = null;
    this.reset();
    this.fighters = null;
    this.effects = null;
    this.audio = null;
    this.round = null;
  }
}
