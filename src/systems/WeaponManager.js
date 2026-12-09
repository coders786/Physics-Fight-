import { WEAPON_ROTATION, getWeapon } from '../weapons/WeaponDefinitions.js';
import { WeaponBehaviors } from '../weapons/WeaponBehaviors.js';
import { ShuffleBag, createRng } from '../utils/RandomUtils.js';

/**
 * WEAPON MANAGER — assignment, cooldowns, ammo and firing dispatch.
 *
 * Fairness rule: both fighters always receive the same weapon in a round.
 * The weapon rotates through a shuffled bag, which keeps match 1 identical to
 * match 2 in starter content but guarantees variety inside a long match.
 */
export class WeaponManager {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps;
    this.projectiles = deps.projectiles;
    this.effects = deps.effects;
    this.audio = deps.audio;
    this.combat = deps.combat;
    this.rng = createRng(0x5eeda11);
    this.bag = new ShuffleBag(WEAPON_ROTATION, { rng: this.rng, repeatGuard: true });
    /** @type {Map<number, object>} playerId -> runtime weapon state */
    this.states = new Map();
    this._currentId = WEAPON_ROTATION[0];
    this._roundWeapon = this._currentId;
    this.dispatchCount = 0;
  }

  init() {
    return this;
  }

  /** Pick the round's weapon. Call once before spawning fighters. */
  nextRoundWeapon(preferredId = null) {
    if (preferredId && WEAPON_ROTATION.includes(preferredId)) {
      this._currentId = preferredId;
    } else {
      this._currentId = this.bag.next() ?? WEAPON_ROTATION[0];
    }
    this._roundWeapon = this._currentId;
    return getWeapon(this._currentId);
  }

  get roundWeapon() {
    return getWeapon(this._roundWeapon);
  }

  /**
   * Attach a weapon to a fighter. Called for each fighter at round spawn.
   * Weapon.js is the visual; this state object is the logic.
   */
  equip(fighter, weaponId = this._roundWeapon) {
    const def = getWeapon(weaponId);
    const state = {
      def,
      weaponId: def.id,
      ammo: def.ammo,
      cooldownMs: 0,
      reloadTimerMs: 0,
      recoilLockMs: 0,
      shotsFired: 0,
    };
    this.states.set(fighter.playerId, state);
    fighter.weaponState = state;
    fighter.setWeapon?.(def);
    return state;
  }

  stateFor(playerId) {
    return this.states.get(playerId) ?? null;
  }

  /**
   * Per-frame update. Advances cooldowns, resolves reloads, and dispatches the
   * behavior strategy when the fighter triggers a shot.
   */
  update(dt, { fighter, intent, aiming }) {
    const state = this.states.get(fighter.playerId);
    if (!state) return;
    state.cooldownMs = Math.max(0, state.cooldownMs - dt);
    state.recoilLockMs = Math.max(0, state.recoilLockMs - dt);

    if (state.reloadTimerMs > 0) {
      state.reloadTimerMs -= dt;
      if (state.reloadTimerMs <= 0) {
        state.reloadTimerMs = 0;
        state.ammo = state.def.ammo;
        this.audio?.play?.('reload');
      }
    }

    const wantsFire = intent.fireHeld && !fighter.eliminated && fighter.canAct;
    if (!wantsFire) return;

    if (state.reloadTimerMs > 0) return;
    if (state.cooldownMs > 0) return;
    if (state.ammo <= 0) {
      if (state.def.reloadMs > 0) state.reloadTimerMs = state.def.reloadMs;
      else state.ammo = state.def.ammo;
      this.audio?.play?.('empty');
      state.cooldownMs = 220;
      return;
    }

    const behavior = WeaponBehaviors.resolve(state.def.behavior);
    const result = behavior({
      manager: this,
      weapon: state.def,
      owner: fighter,
      aim: {
        angle: aiming.angle,
        canFire: this.canFire(state),
        muzzleX: fighter.weapon?.muzzleX ?? fighter.x,
        muzzleY: fighter.weapon?.muzzleY ?? fighter.y,
      },
      fighter,
      rng: this.rng,
    });

    if (!result || !result.shots?.length) return;

    // ---- Consume + present ------------------------------------------
    state.cooldownMs = state.def.fireIntervalMs;
    state.ammo = state.def.ammo === Infinity ? Infinity : state.ammo - (result.consumedAmmo ?? 1);
    state.shotsFired += 1;
    this.dispatchCount += 1;

    for (const shot of result.shots) {
      this.projectiles.spawn({
        ...shot,
        ownerId: fighter.playerId,
        x: fighter.weapon?.muzzleX ?? fighter.x,
        y: fighter.weapon?.muzzleY ?? fighter.y,
        ownerFighter: fighter,
      });
    }

    // Recoil kick on the shooter.
    if (result.recoil) {
      fighter.applyRecoil?.(result.recoil);
    }
    fighter.weapon?.fire?.({
      jitterDeg: result.jitterDeg ?? 0,
      flashScale: state.def.muzzleFlashScale ?? 1,
    });
    this.effects?.muzzleFlash?.(fighter.weapon?.muzzleX ?? fighter.x, fighter.weapon?.muzzleY ?? fighter.y, {
      angle: aiming.angle,
      scale: state.def.muzzleFlashScale ?? 1,
      weaponId: state.def.id,
    });
    this.effects?.shake?.((state.def.shake ?? 0) * 0.4);
    this.effects?.hitStop?.(state.def.hitStopMs ?? 0);
    this.audio?.play?.(state.def.id === 'rocket_launcher' ? 'rocket_fire' : 'shot', {
      weaponId: state.def.id,
    });

    if (state.ammo <= 0 && state.def.reloadMs > 0) {
      state.reloadTimerMs = state.def.reloadMs;
    }
  }

  canFire(state) {
    return state.ammo > 0 && state.reloadTimerMs <= 0 && state.cooldownMs <= 0;
  }

  /** Called by RoundManager when the round actually begins. */
  resetRound() {
    for (const state of this.states.values()) {
      state.ammo = state.def.ammo;
      state.cooldownMs = 0;
      state.reloadTimerMs = 0;
      state.shotsFired = 0;
    }
    this.dispatchCount = 0;
  }

  reset() {
    this.states.clear();
    this.bag.reset();
    this.dispatchCount = 0;
  }

  destroy() {
    this.reset();
    this.scene = null;
    this.projectiles = null;
  }
}
