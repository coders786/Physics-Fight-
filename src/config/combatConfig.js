/**
 * COMBAT CONFIG (spec 3.3, 3.6, 3.7, 3.8, 3.9).
 *
 * Every number the weapon, damage and pickup systems read lives here or in
 * `weapons/WeaponDefinitions.js`. Nothing in this file is behaviour; it is all
 * tuning.
 */

/** Aiming with a keyboard (spec 3.3). */
export const AIM_CONFIG = Object.freeze({
  /** Aim-down while grounded: degrees below horizontal. */
  GROUND_AIM_DOWN_DEG: 40,
  /** Aim-down in the air with no horizontal key: straight down. */
  AIR_AIM_STRAIGHT_DOWN_DEG: 90,
  /** Muzzle offset from the fighter centre along the aim. */
  MUZZLE_DISTANCE_PX: 30,
  /**
   * Soft aim assist for straight-line weapons: if the opponent is within
   * `VERTICAL_WINDOW_DEG` of the aim line, rotate toward them by up to
   * `MAX_CORRECTION_DEG`. It never tracks horizontally.
   */
  AIM_ASSIST_ENABLED: true,
  AIM_ASSIST_VERTICAL_WINDOW_DEG: 10,
  AIM_ASSIST_MAX_CORRECTION_DEG: 10,
  /** Weapons that may use assist: straight-line only. */
  AIM_ASSIST_BEHAVIORS: Object.freeze(['bullet', 'spray', 'chargeBeam', 'pushBeam']),
});

/** Damage pipeline (spec 3.6). */
export const DAMAGE_CONFIG = Object.freeze({
  /** How long a damage-log entry stays relevant, for elimination captions. */
  LOG_WINDOW_MS: 4000,
  /** Fall attribution: a fall with no cause in this window is 'walked off'. */
  FALL_ATTRIBUTION_MS: 4000,
  /** Sustained sources tick at these intervals. */
  BEAM_TICK_MS: 50,
  FLAME_TICK_MS: 50,
  CRUSH_TICK_MS: 100,
});

/** Status effects (spec 3.7). */
export const STATUS_CONFIG = Object.freeze({
  burn: {
    durationMs: 2500,
    damagePerSecond: 3,
    /** Re-applying refreshes the timer and never stacks. */
    stacks: false,
  },
  caged: {
    durationMs: 2600,
    /** Immunity to a new cage after release. */
    immunityMs: 2000,
    wallHp: 40,
    mass: 12,
    interiorSizePx: 74,
    /** Damage a dash into a wall deals to the cage. */
    dashDamage: 14,
    /** Damage a jump into the roof deals. */
    jumpDamage: 6,
  },
  shielded: {
    durationMs: 6000,
    damageMult: 0.5,
    knockbackMult: 0.5,
  },
  overdrive: {
    durationMs: 8000,
    dashCooldownSteps: 33, // 0.55 s
  },
});

/** Pickups (spec 3.9). */
export const PICKUP_CONFIG = Object.freeze({
  /** First drop this long into a round, then one every min..max. */
  FIRST_DROP_MS: 6000,
  INTERVAL_MIN_MS: 9000,
  INTERVAL_MAX_MS: 13000,
  /** Only one on the field at a time. */
  MAX_ACTIVE: 1,
  /** Never spawn within this radius of a fighter: pickups are a race, not a gift. */
  MIN_DISTANCE_FROM_FIGHTER_PX: 80,
  /** Capsule geometry. */
  WIDTH_PX: 36,
  HEIGHT_PX: 24,
  /** Descent. */
  DESCENT_SPEED: 1.6,
  SWAY_PX: 6,
  /** Wait this long after landing, then blink out. */
  LINGER_MS: 8000,
  BLINK_MS: 1500,
  types: Object.freeze({
    shield: { id: 'shield', label: 'S', colour: 0x63e6f2 },
    overdrive: { id: 'overdrive', label: 'E', colour: 0xf2c94c },
    medkit: { id: 'medkit', label: '+', colour: 0x2fb67a, heal: 30 },
  }),
});

/**
 * Weapon assignment (spec 3.8).
 *
 * Each player draws from their OWN bag of all 12 weapons, so everyone sees
 * every weapon once before any repeat. The two draws may differ in power by at
 * most `MAX_POWER_GAP`; if they do, redraw the second player's weapon.
 */
export const ASSIGNMENT_CONFIG = Object.freeze({
  MAX_POWER_GAP: 1,
  /** Dev overlay flags a weapon above this win rate for a numbers pass. */
  WIN_RATE_ALERT: 0.6,
  WIN_RATE_MIN_ROUNDS: 30,
});
