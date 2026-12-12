import { WEAPON_IDS, WEAPON_ROTATION, getWeapon } from '../weapons/WeaponDefinitions.js';
import { WeaponBehaviors } from '../weapons/WeaponBehaviors.js';
import { createRng } from '../utils/RandomUtils.js';
import { ASSIGNMENT_CONFIG } from '../config/combatConfig.js';

/**
 * WEAPON MANAGER — assignment, per-weapon state, and firing dispatch (3.2, 3.8).
 *
 * Every weapon must obey a rule before it can fire: ammo, cooldown, charge or
 * fuel. That rule lives here, in one update loop, so no behaviour can bypass it
 * (spec 3.5). Behaviour functions only build a *descriptor* of what the shot
 * looks like; this manager consumes the state.
 *
 * Assignment (spec 3.8):
 *   - each player draws from their OWN shuffled bag of all 12 weapons
 *   - the two draws must be within MAX_POWER_GAP of each other
 *   - a rejected draw is swapped with the next compatible weapon in the other
 *     player's bag, so nobody is punished for a bad roll
 */
export class WeaponManager {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps;
    this.projectiles = deps.projectiles;
    this.beams = deps.beams;
    this.effects = deps.effects;
    this.audio = deps.audio;
    this.combat = deps.combat;
    this.status = deps.status;
    this.cages = deps.cages;
    this.arena = deps.arena;
    this.world = deps.world;
    this.jetArrows = deps.jetArrows;
    this.rng = createRng(0x5eeda11);
    this._fighters = deps.fighters ?? [];

    /** @type {Map<number, object>} playerId -> runtime weapon state */
    this.states = new Map();
    /** @type {Map<number, object>} playerId -> shuffle bag of weapon ids */
    this.bags = new Map();
    /** Dev override: force the next round to this weapon id for both players. */
    this.forcedId = null;
    /** Weapons seen this match, for the acceptance test / dev overlay. */
    this.seenIds = [];
    this.dispatchCount = 0;
    this.roundId = null;
    this._roundWeapon = null;
    this._pickSeq = 0;
  }

  /** Table order, for the dev overlay (Shift+1..0 = force weapon). */
  get allIds() {
    return WEAPON_IDS;
  }

  init() {
    // BeamSystem needs the fighter list to resolve body -> fighter.
    if (this.beams) this.beams.$.fighters = this._fighters;
    this.chargeStarted = (fighter, def) => {
      this.effects?.ring?.(fighter.weapon?.muzzleX ?? fighter.x, fighter.weapon?.muzzleY ?? fighter.y, {
        startScale: 0.2, endScale: 0.7, life: def.chargeMs, alpha: 0.6, tint: def.colour,
      });
    };
    this.chargeCancelled = (fighter) => {
      this.effects?.debrisPuff?.(fighter.weapon?.muzzleX ?? fighter.x, fighter.weapon?.muzzleY ?? fighter.y, 'fx_smoke', 2);
    };
    return this;
  }

  setFighters(fighters) {
    this._fighters = fighters;
    return this;
  }

  /* ------------------------------------------------------------------ */
  /*  Assignment (spec 3.8)                                              */
  /* ------------------------------------------------------------------ */

  /**
   * Each player has a bag holding one CYCLE: a permutation of all 12 weapons.
   * One weapon is dealt per round, so a cycle lasts exactly 12 rounds, and both
   * players' cycles start and end together (each draws exactly once per round).
   *
   * That synchronisation is what makes fair pairing trivial and exact:
   *
   *   1. both bags are reshuffled together at the start of a cycle
   *   2. each bag is stably sorted by power, so index i of bag 1 and index i of
   *      bag 2 always have the SAME power — a gap of 0, not "at most 1"
   *   3. the 12 PAIRS are then shuffled together, so the order of play is still
   *      random and the same weapon is not always in the same round
   *
   * Sorting is stable and the pre-sort permutation is random, so the order of
   * weapons inside a power band is random too. Nobody can be handed a weaker
   * weapon than the opponent for a whole match, and nobody sees a weapon twice
   * before they have seen all 12.
   *
   * `forcedId` (dev tools) bypasses the bags entirely and never consumes them,
   * so debugging cannot desynchronise a cycle.
   */
  _makeBag(playerId) {
    const bag = { playerId, order: [], index: 0, cycles: 0 };
    this.bags.set(playerId, bag);
    return bag;
  }

  _shuffledWeaponOrder() {
    const arr = WEAPON_IDS.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  /**
   * Start a fresh, jointly-planned cycle for both players.
   * See the class comment above for why this is exact.
   */
  _startCycle(b1, b2) {
    const order1 = this._shuffledWeaponOrder();
    const order2 = this._shuffledWeaponOrder();

    // Stable sort by power: equal-power weapons keep their random relative
    // order, so within a power band the sequence still varies between cycles.
    const byPower = (a, b) => this._powerOf(a) - this._powerOf(b);
    const sorted1 = order1.slice().sort(byPower);
    const sorted2 = order2.slice().sort(byPower);

    // Pair index-to-index, then shuffle the PAIRS so play order is random.
    const pairs = sorted1.map((id, i) => ({ 1: id, 2: sorted2[i] }));
    for (let i = pairs.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      const tmp = pairs[i];
      pairs[i] = pairs[j];
      pairs[j] = tmp;
    }

    b1.order = pairs.map((p) => p[1]);
    b2.order = pairs.map((p) => p[2]);
    b1.index = 0;
    b2.index = 0;
    b1.cycles += 1;
    b2.cycles += 1;

    /**
     * Round 1 of a match is a mirror handgun duel (spec 1.11 / 6.7). Move the
     * handgun to the front of BOTH cycles — the pair stays fair because both
     * players get the same weapon.
     */
    if (this._pickSeq === 0) {
      for (const bag of [b1, b2]) {
        const at = bag.order.indexOf('handgun');
        if (at > 0) {
          bag.order.splice(at, 1);
          bag.order.unshift('handgun');
        }
      }
    }
    this.cycleStats = this.cycleStats ?? { cycles: 0, maxGap: 0 };
    this.cycleStats.cycles += 1;
  }

  /**
   * Pick both players' weapons for the round.
   * Returns `{ 1: id, 2: id }`.
   */
  nextRoundPair() {
    if (this.forcedId) {
      this._roundPair = { 1: this.forcedId, 2: this.forcedId };
      this._roundWeapon = this.forcedId;
      return this._roundPair;
    }

    const b1 = this.bags.get(1) ?? this._makeBag(1);
    const b2 = this.bags.get(2) ?? this._makeBag(2);

    // Both cycles are consumed one per round, so they are refilled together.
    if (!b1.order.length || !b2.order.length || b1.index >= b1.order.length || b2.index >= b2.order.length) {
      this._startCycle(b1, b2);
    }

    const id1 = b1.order[b1.index];
    const id2 = b2.order[b2.index];
    b1.index += 1;
    b2.index += 1;
    this._pickSeq += 1;
    this.seenIds.push(id1, id2);

    const gap = Math.abs(this._powerOf(id1) - this._powerOf(id2));
    this.cycleStats.maxGap = Math.max(this.cycleStats.maxGap, gap);
    this.lastPairDebug = { picked: [id1, id2], gap, cycle: b1.cycles };

    this._roundPair = { 1: id1, 2: id2 };
    this._roundWeapon = id1;
    return this._roundPair;
  }

  /** Used by the HUD/dev overlay. */
  _powerOf(id) {
    return getWeapon(id).power;
  }

  /** Legacy single-weapon API (used by the HUD and tests). */
  nextRoundWeapon(preferredId = null) {
    if (preferredId) this.forcedId = preferredId;
    this.nextRoundPair();
    return this.roundWeapon;
  }

  get roundWeapon() {
    return getWeapon(this._roundWeapon ?? WEAPON_IDS[0]);
  }

  get roundPairIds() {
    return this._roundPair ?? { 1: 'handgun', 2: 'handgun' };
  }

  /* ------------------------------------------------------------------ */
  /*  Equip                                                              */
  /* ------------------------------------------------------------------ */

  equip(fighter, weaponId = null) {
    const id = weaponId ?? this._roundPair?.[fighter.playerId] ?? 'handgun';
    const def = getWeapon(id);
    const overdrive = this.status?.has(fighter, 'overdrive');
    const state = {
      def,
      weaponId: def.id,
      ammo: def.ammo ?? Infinity,
      cooldownMs: 0,
      reloadTimerMs: 0,
      recoilLockMs: 0,
      shotsFired: 0,
      /** Spray control (SMG). */
      spreadHeat: 0,
      /** Laser charge. */
      charging: false,
      chargeMs: 0,
      /** Flamethrower fuel. */
      fuelMs: def.fuelMs ?? 0,
      /** Sustained sources currently running. */
      beamId: null,
      coneSourceId: null,
      coneActive: false,
      coneTickMs: 0,
      /** Single-shot weapons require a release between shots (spec 3.5). */
      fireLatched: false,
      /** Overdrive dash cooldown override (read by Fighter). */
      overdrive: !!overdrive,
    };
    this.states.set(fighter.playerId, state);
    fighter.weaponState = state;
    fighter.setWeapon?.(def);
    return state;
  }

  stateFor(playerId) {
    return this.states.get(playerId) ?? null;
  }

  /* ------------------------------------------------------------------ */
  /*  Fixed-step update                                                  */
  /* ------------------------------------------------------------------ */

  update(dt, { fighter, intent, aiming }) {
    const state = this.states.get(fighter.playerId);
    if (!state) return;
    const def = state.def;
    const tick = this.$.physics?.tick ?? 0;

    state.cooldownMs = Math.max(0, state.cooldownMs - dt);
    state.recoilLockMs = Math.max(0, state.recoilLockMs - dt);
    state.spreadHeat = Math.max(0, state.spreadHeat - dt / Math.max(1, def.spreadRecoverMs ?? 400));

    // Fuel refills when the trigger is released: a full tank takes
    // `fuelRegenMs` of not firing (spec 3.4, flamethrower).
    if (!intent?.fireHeld && (def.fuelMs ?? 0) > 0) {
      const regenMs = def.fuelRegenMs ?? def.fuelMs;
      state.fuelMs = Math.min(def.fuelMs, state.fuelMs + (dt / regenMs) * def.fuelMs);
    }

    if (state.reloadTimerMs > 0) {
      state.reloadTimerMs -= dt;
      if (state.reloadTimerMs <= 0) {
        state.reloadTimerMs = 0;
        state.ammo = def.ammo ?? Infinity;
        state.spreadHeat = 0;
        this.audio?.play?.('reload');
      }
      return;
    }

    const canAct = fighter.canAct && !fighter.eliminated;
    const wantsFire = !!intent?.fireHeld && canAct;

    // ---- Charge weapons (laser) ---------------------------------------
    if (def.behavior === 'chargeBeam') {
      this._updateCharge(dt, state, fighter, intent, aiming, canAct);
      return;
    }

    // ---- Flamethrower: sustained fuel burn ------------------------------
    if (def.behavior === 'cone') {
      this._updateCone(dt, state, fighter, intent, aiming, wantsFire);
      return;
    }

    // ---- Staff: trigger starts a beam ----------------------------------
    if (def.behavior === 'pushBeam') {
      if (!wantsFire) return;
      if (!this.canFire(state)) return;
      state.cooldownMs = def.cooldownMs;
      state.shotsFired += 1;
      this.dispatchCount += 1;
      this._aimAssist(fighter, aiming, def);
      const beam = this.beams?.firePush({ fighter, weapon: def, angle: this._assistedAngle(fighter, aiming, def) });
      state.beamId = beam?.sourceId ?? null;
      fighter.weapon?.fire?.({ jitterDeg: 0, flashScale: 1 });
      this.effects?.muzzleFlash?.(fighter.weapon?.muzzleX ?? fighter.x, fighter.weapon?.muzzleY ?? fighter.y, {
        angle: aiming.angle, weaponId: def.id,
      });
      this.emitFired(fighter, def, { kind: 'staff' });
      return;
    }

    if (!wantsFire) {
      state.fireLatched = false;
      if (def.behavior === 'bullet' || def.behavior === 'spray') state.spreadHeat = 0;
      return;
    }
    if (!this.canFire(state)) {
      if (state.ammo <= 0 && def.ammo !== null) this._startReload(state);
      return;
    }

    // spec 3.5: holding fire repeats at the weapon's cadence, but ONLY for
    // weapons that are meant to auto-repeat. A single-shot weapon (sniper,
    // rocket, piano, ...) requires a release before it will fire again.
    if (!def.autoFire && state.fireLatched) return;
    if (!def.autoFire) state.fireLatched = true;

    const behavior = WeaponBehaviors.resolve(def.behavior);
    const angle = this._assistedAngle(fighter, aiming, def);
    const result = behavior({
      manager: this,
      weapon: def,
      owner: fighter,
      aim: {
        angle,
        rawAngle: aiming.angle,
        canFire: this.canFire(state),
        muzzleX: fighter.weapon?.muzzleX ?? fighter.x,
        muzzleY: fighter.weapon?.muzzleY ?? fighter.y,
      },
      fighter,
      rng: this.rng,
      state,
      systems: {
        beams: this.beams,
        projectiles: this.projectiles,
        status: this.status,
        cages: this.cages,
        arena: this.arena,
        world: this.world,
      },
      tick,
    });

    if (!result) return; // withheld

    // ---- Self-propel: the shooter becomes the projectile (Jet Arrow) ----
    if (result.selfPropel) {
      state.cooldownMs = def.cooldownMs;
      state.shotsFired += 1;
      this.dispatchCount += 1;
      this.jetArrows?.launch(fighter, result.selfPropel);
      this.effects?.shake?.(2);
      this.audio?.play?.('jet_launch');
      this.emitFired(fighter, def, result);
      return;
    }

    // ---- Consume ------------------------------------------------------
    state.cooldownMs = def.cooldownMs;
    if (def.ammo !== null) {
      state.ammo = Math.max(0, state.ammo - (result.consumedAmmo ?? 1));
    }
    state.shotsFired += 1;
    this.dispatchCount += 1;
    if ((def.behavior === 'spray' || def.behavior === 'bullet') && def.spreadShots) {
      state.spreadHeat = Math.min(1, state.spreadHeat + 1 / def.spreadShots);
    }

    for (const shot of result.shots ?? []) {
      this.projectiles.spawn({
        ...shot,
        ownerId: fighter.playerId,
        x: fighter.weapon?.muzzleX ?? fighter.x,
        y: fighter.weapon?.muzzleY ?? fighter.y,
        ownerFighter: fighter,
      });
    }

    for (const body of result.bodies ?? []) {
      this.world?.spawnHeavyBody?.({
        ...body,
        ownerId: fighter.playerId,
        ownerFighter: fighter,
      });
    }

    if (result.recoil) fighter.applyRecoil?.(result.recoil, def.recoilCap ?? null);
    fighter.weapon?.fire?.({
      jitterDeg: result.jitterDeg ?? 0,
      flashScale: def.muzzleFlashScale ?? 1,
    });
    this.effects?.muzzleFlash?.(fighter.weapon?.muzzleX ?? fighter.x, fighter.weapon?.muzzleY ?? fighter.y, {
      angle,
      scale: def.muzzleFlashScale ?? 1,
      weaponId: def.id,
    });
    this.effects?.shake?.((result.shake ?? this._shakeFor(def)) * 0.4);
    this.effects?.hitStop?.(result.hitStopMs ?? this._hitStopFor(def));
    this.audio?.play?.(this._soundFor(def));
    this.emitFired(fighter, def, result);

    if (def.ammo !== null && state.ammo <= 0) this._startReload(state);
  }

  _startReload(state) {
    const def = state.def;
    if ((def.reloadMs ?? 0) > 0) {
      state.reloadTimerMs = def.reloadMs;
      this.audio?.play?.('reload');
    } else {
      state.ammo = def.ammo ?? Infinity;
      state.cooldownMs = Math.max(state.cooldownMs, 220);
      this.audio?.play?.('empty');
    }
  }

  emitFired(fighter, def, result) {
    this.roundEmit?.({ kind: 'weapon:fired', playerId: fighter.playerId, weaponId: def.id, result });
    this.lastFired = { playerId: fighter.playerId, weaponId: def.id, tick: this.$.physics?.tick ?? 0, result };
  }

  /** Hook so ArenaScene/RoundManager can forward `weapon:fired` to the bus. */
  onFired(fn) {
    this.roundEmit = fn;
  }

  /* ------------------------------------------------------------------ */
  /*  Charge (laser)                                                     */
  /* ------------------------------------------------------------------ */

  _updateCharge(dt, state, fighter, intent, aiming, canAct) {
    const def = state.def;
    const wantsFire = !!intent?.fireHeld && canAct;

    if (!wantsFire) {
      state.fireLatched = false;
      // Releasing before the charge completes cancels it and never fires
      // (spec 3.13 acceptance: "early release doesn't fire").
      if (state.charging) {
        state.charging = false;
        state.chargeMs = 0;
        state.cooldownMs = Math.max(state.cooldownMs, def.cancelCooldownMs ?? 300);
        this.audio?.play?.('charge_cancel');
        this.chargeCancelled?.(fighter, def);
      }
      return;
    }
    if (state.cooldownMs > 0) return;

    if (!state.charging) {
      state.charging = true;
      state.chargeMs = 0;
      this.audio?.play?.('charge_start');
      this.chargeStarted?.(fighter, def);
    }
    state.chargeMs += dt;

    if (state.chargeMs >= def.chargeMs) {
      state.charging = false;
      state.chargeMs = 0;
      state.cooldownMs = def.cooldownMs;
      state.shotsFired += 1;
      this.dispatchCount += 1;
      const angle = this._assistedAngle(fighter, aiming, def);
      this.beams?.fireLaser({ fighter, weapon: def, angle });
      fighter.weapon?.fire?.({ jitterDeg: 0, flashScale: 1 });
      this.effects?.shake?.(2.2);
      this.emitFired(fighter, def, { kind: 'laser' });
    }
  }

  /** Movement scale while charging (read by Fighter). */
  moveScaleFor(fighter) {
    const state = this.states.get(fighter?.playerId);
    if (!state?.charging) return 1;
    return state.def.chargeMoveScale ?? 1;
  }

  isCharging(fighter) {
    return !!this.states.get(fighter?.playerId)?.charging;
  }

  /* ------------------------------------------------------------------ */
  /*  Cone (flamethrower)                                                */
  /* ------------------------------------------------------------------ */

  _updateCone(dt, state, fighter, intent, aiming, wantsFire) {
    const def = state.def;
    state.coneTickMs = Math.max(0, state.coneTickMs - dt);

    if (!wantsFire || state.fuelMs <= 0) {
      if (state.coneActive) {
        state.coneActive = false;
        this.coneStopped?.(fighter, def, state);
      }
      if (state.fuelMs <= 0 && wantsFire) this.audio?.play?.('empty');
      return;
    }

    if (!state.coneActive) {
      state.coneActive = true;
      this.coneStarted?.(fighter, def, state);
    }
    // 1.5 dmg every 50 ms = exactly 30 dps, fuel 3.0 s = 90 damage max.
    if (state.coneTickMs <= 0) {
      state.coneTickMs += def.tickMs ?? 50;
      state.fuelMs = Math.max(0, state.fuelMs - (def.tickMs ?? 50));
      state.shotsFired += 1;
      this.dispatchCount += 1;
      this._aimAssist(fighter, aiming, def);
      this.beams?.fireCone({ fighter, weapon: def, angle: this._assistedAngle(fighter, aiming, def) });
      this.effects?.muzzleFlash?.(fighter.weapon?.muzzleX ?? fighter.x, fighter.weapon?.muzzleY ?? fighter.y, {
        angle: aiming.angle, scale: 0.8, weaponId: def.id,
      });
      this.emitFired(fighter, def, { kind: 'flame' });
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Aim (spec 3.3)                                                     */
  /* ------------------------------------------------------------------ */

  _aimAssist(fighter, aiming, def) {
    // Assist is resolved in Fighter.updateTick and stored; WeaponManager only
    // consumes it. This function exists so behaviours never have to think
    // about it.
    void fighter;
    void aiming;
    void def;
  }

  _assistedAngle(fighter, aiming, def) {
    void def;
    return fighter.aimAssistAngle ?? aiming.angle;
  }

  /* ------------------------------------------------------------------ */

  canFire(state) {
    if (!state) return false;
    const def = state.def;
    if (def.ammo !== null && state.ammo <= 0) return false;
    if (state.reloadTimerMs > 0) return false;
    if (state.cooldownMs > 0) return false;
    return true;
  }

  _shakeFor(def) {
    if (def.class === 'heavy') return 6;
    if (def.damage >= 30) return 3;
    return 0.8;
  }

  _hitStopFor(def) {
    if (def.class === 'heavy') return 36;
    if (def.damage >= 30) return 18;
    return 8;
  }

  _soundFor(def) {
    if (def.class === 'heavy') return 'rocket_fire';
    if (def.behavior === 'bullet' && def.damage >= 30) return 'sniper_fire';
    return 'shot';
  }

  /* ------------------------------------------------------------------ */

  resetRound() {
    for (const state of this.states.values()) {
      state.ammo = state.def.ammo ?? Infinity;
      state.cooldownMs = 0;
      state.reloadTimerMs = 0;
      state.shotsFired = 0;
      state.spreadHeat = 0;
      state.charging = false;
      state.chargeMs = 0;
      state.fuelMs = state.def.fuelMs ?? 0;
      state.coneActive = false;
      state.coneTickMs = 0;
      state.fireLatched = false;
    }
    this.dispatchCount = 0;
  }

  reset() {
    this.states.clear();
    this.bags.clear();
    this.seenIds = [];
    this.dispatchCount = 0;
    this.forcedId = null;
    this._roundPair = null;
    this._pickSeq = 0;
    this.cycleStats = { cycles: 0, maxGap: 0 };
    this.lastPairDebug = null;
    this._roundWeapon = null;
  }

  destroy() {
    this.reset();
    this.scene = null;
    this.projectiles = null;
  }
}

export { WEAPON_ROTATION };
