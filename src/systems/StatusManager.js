import { STATUS_CONFIG } from '../config/combatConfig.js';

/**
 * STATUS MANAGER — Burn, Caged, Shielded, Overdrive (spec 3.7).
 *
 * Status is stored per fighter in one place so damage maths never has to ask
 * "is this shielded?" in three different modules. Damage still flows through
 * CombatManager; this manager only owns timers and the multipliers that
 * CombatManager reads.
 *
 * Burn is a sustained source: it ticks on its own 100 ms timer and calls
 * `applyDamage` with a stable sourceId. Re-applying refreshes the timer and
 * never stacks (spec 3.7).
 *
 * The shielded/overdrive timers write the legacy fighter fields
 * (`hasShield` / `shieldTimerMs`) so Chunk 1-2 code keeps working unchanged.
 */
export class StatusManager {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { combat, effects, audio, fighters }
    this.fighters = deps.fighters ?? [];
    /** @type {Map<number, object>} playerId -> status record */
    this.records = new Map();
    this.tick = 0;
    this._burnSeq = 0;
    this.events = [];
  }

  init() {
    return this;
  }

  setFighters(fighters) {
    this.fighters = fighters;
    return this;
  }

  record(fighterOrId) {
    const id = typeof fighterOrId === 'number' ? fighterOrId : fighterOrId?.playerId;
    if (id == null) return null;
    let rec = this.records.get(id);
    if (!rec) {
      rec = {
        playerId: id,
        burnMs: 0,
        burnSourceId: null,
        burnAccumMs: 0,
        cageMs: 0,
        cageImmunityMs: 0,
        shieldMs: 0,
        overdriveMs: 0,
      };
      this.records.set(id, rec);
    }
    return rec;
  }

  has(fighter, kind) {
    const rec = this.record(fighter);
    if (!rec) return false;
    if (kind === 'burn') return rec.burnMs > 0;
    if (kind === 'caged') return rec.cageMs > 0;
    if (kind === 'shielded') return rec.shieldMs > 0;
    if (kind === 'overdrive') return rec.overdriveMs > 0;
    return false;
  }

  /** Remaining time for HUD underlines; 0 when inactive. */
  remaining(fighter, kind) {
    const rec = this.record(fighter);
    if (!rec) return 0;
    if (kind === 'burn') return rec.burnMs;
    if (kind === 'caged') return rec.cageMs;
    if (kind === 'shielded') return rec.shieldMs;
    if (kind === 'overdrive') return rec.overdriveMs;
    return 0;
  }

  /** Fraction 0..1 of the effect's full duration, for draining underlines. */
  fraction(fighter, kind) {
    const cfg = STATUS_CONFIG[kind];
    if (!cfg) return 0;
    return Math.max(0, Math.min(1, this.remaining(fighter, kind) / cfg.durationMs));
  }

  /**
   * Apply (or refresh) a status. Returns true when it actually changed state,
   * which the HUD uses to pop the tag.
   */
  apply(fighter, kind, { ownerId = 0, sourceId = null, durationMs = null } = {}) {
    const rec = this.record(fighter);
    if (!rec || !fighter) return false;
    const cfg = STATUS_CONFIG[kind];
    if (!cfg) return false;

    if (kind === 'burn') {
      // Refresh, never stack: a second flamethrower keeps the last source.
      const wasActive = rec.burnMs > 0;
      rec.burnMs = Math.max(rec.burnMs, durationMs ?? cfg.durationMs);
      if (!wasActive) {
        this._burnSeq += 1;
        rec.burnSourceId = sourceId ?? `burn:${this._burnSeq}`;
        rec.burnOwnerId = ownerId;
        rec.burnAccumMs = 0;
        this.events.push({ kind: 'status', status: 'burn', playerId: fighter.playerId, active: true });
      }
      return !wasActive;
    }

    if (kind === 'caged') {
      if (rec.cageImmunityMs > 0) return false;
      const wasActive = rec.cageMs > 0;
      rec.cageMs = durationMs ?? cfg.durationMs;
      if (!wasActive) {
        this.events.push({ kind: 'status', status: 'caged', playerId: fighter.playerId, active: true });
      }
      return !wasActive;
    }

    if (kind === 'shielded') {
      const wasActive = rec.shieldMs > 0;
      rec.shieldMs = durationMs ?? cfg.durationMs;
      fighter.shieldTimerMs = Math.max(fighter.shieldTimerMs ?? 0, rec.shieldMs);
      fighter.hasShield = true;
      if (!wasActive) this.events.push({ kind: 'status', status: 'shielded', playerId: fighter.playerId, active: true });
      return !wasActive;
    }

    if (kind === 'overdrive') {
      const wasActive = rec.overdriveMs > 0;
      rec.overdriveMs = durationMs ?? cfg.durationMs;
      fighter.overdriveActive = true;
      if (!wasActive) this.events.push({ kind: 'status', status: 'overdrive', playerId: fighter.playerId, active: true });
      return !wasActive;
    }

    return false;
  }

  clear(fighter, kind = null) {
    const rec = this.record(fighter);
    if (!rec) return;
    if (kind == null || kind === 'burn') rec.burnMs = 0;
    if (kind == null || kind === 'caged') {
      /**
       * Clearing a cage early (broken walls, death, round reset) must arm the
       * anti-loop immunity exactly like natural expiry does, or a fighter can
       * be re-caged the instant the walls come down.
       */
      if (rec.cageMs > 0) {
        rec.cageImmunityMs = Math.max(rec.cageImmunityMs, STATUS_CONFIG.caged.immunityMs);
        this.$.cages?.release?.(fighter?.playerId, 'cleared');
      }
      rec.cageMs = 0;
    }
    if (kind == null || kind === 'shielded') {
      rec.shieldMs = 0;
      if (fighter) {
        fighter.shieldTimerMs = 0;
        fighter.hasShield = false;
      }
    }
    if (kind == null || kind === 'overdrive') {
      rec.overdriveMs = 0;
      if (fighter) fighter.overdriveActive = false;
    }
  }

  /**
   * Fixed-step advance. Burn ticks at 10 Hz so 3 dps = 0.3 HP per tick and the
   * HUD can read a steady drain instead of 60 tiny hits.
   */
  update(dt) {
    this.tick += 1;
    const fighters = this.fighters ?? [];
    for (const fighter of fighters) {
      const rec = this.record(fighter);
      if (!rec) continue;

      // ---- Burn ------------------------------------------------------
      if (rec.burnMs > 0) {
        rec.burnMs = Math.max(0, rec.burnMs - dt);
        rec.burnAccumMs += dt;
        while (rec.burnAccumMs >= 100) {
          rec.burnAccumMs -= 100;
          const per = (STATUS_CONFIG.burn.damagePerSecond * 100) / 1000;
          this.$.combat?.applyDamage(fighter, {
            sourceId: rec.burnSourceId ?? 'burn',
            attackerId: rec.burnOwnerId ?? 0,
            baseDamage: per,
            type: 'burn',
            hitPoint: { x: fighter.x, y: fighter.y },
            dedupeClass: 'continuous',
            once: false,
            silent: true,
            noKnockback: true,
          });
        }
        if (rec.burnMs <= 0) {
          rec.burnSourceId = null;
          this.events.push({ kind: 'status', status: 'burn', playerId: fighter.playerId, active: false });
        }
      }

      // ---- Cage timer (walls are owned by CageManager) -----------------
      if (rec.cageMs > 0) {
        rec.cageMs = Math.max(0, rec.cageMs - dt);
        if (rec.cageMs <= 0) {
          rec.cageImmunityMs = STATUS_CONFIG.caged.immunityMs;
          this.events.push({ kind: 'status', status: 'caged', playerId: fighter.playerId, active: false });
          this.$.cages?.release(fighter.playerId, 'expired');
        }
      } else if (rec.cageImmunityMs > 0) {
        rec.cageImmunityMs = Math.max(0, rec.cageImmunityMs - dt);
      }

      // ---- Shield -----------------------------------------------------
      if (rec.shieldMs > 0) {
        rec.shieldMs = Math.max(0, rec.shieldMs - dt);
        fighter.shieldTimerMs = rec.shieldMs;
        fighter.hasShield = rec.shieldMs > 0;
        if (rec.shieldMs <= 0) {
          fighter.hasShield = false;
          this.events.push({ kind: 'status', status: 'shielded', playerId: fighter.playerId, active: false });
        }
      }

      // ---- Overdrive: 8 s of a 0.55 s dash cooldown --------------------
      if (rec.overdriveMs > 0) {
        rec.overdriveMs = Math.max(0, rec.overdriveMs - dt);
        fighter.overdriveActive = rec.overdriveMs > 0;
        if (fighter.grounded || fighter.dashCooldownSteps <= 0) {
          // Never shorten a cooldown that is already below the overdrive cap.
          const cap = STATUS_CONFIG.overdrive.dashCooldownSteps;
          if (fighter.dashCooldownSteps > cap) fighter.dashCooldownSteps = cap;
        }
        if (rec.overdriveMs <= 0) {
          fighter.overdriveActive = false;
          this.events.push({ kind: 'status', status: 'overdrive', playerId: fighter.playerId, active: false });
        }
      }
    }
  }

  /** Damage multiplier applied by CombatManager (spec 3.6 order). */
  damageMultiplier(fighter) {
    const rec = this.record(fighter);
    if (!rec || rec.shieldMs <= 0) return 1;
    return STATUS_CONFIG.shielded.damageMult;
  }

  knockbackMultiplier(fighter) {
    const rec = this.record(fighter);
    if (!rec || rec.shieldMs <= 0) return 1;
    return STATUS_CONFIG.shielded.knockbackMult;
  }

  drainEvents() {
    const out = this.events.slice();
    this.events.length = 0;
    return out;
  }

  reset() {
    for (const rec of this.records.values()) {
      const fighter = (this.fighters ?? []).find((f) => f.playerId === rec.playerId);
      if (fighter) {
        fighter.hasShield = false;
        fighter.shieldTimerMs = 0;
        fighter.overdriveActive = false;
      }
    }
    this.records.clear();
    this.events.length = 0;
    this._burnSeq = 0;
    this.tick = 0;
  }

  destroy() {
    this.reset();
    this.records.clear();
    this.fighters = null;
    this.scene = null;
  }
}
