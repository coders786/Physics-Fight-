/**
 * FEEL CONFIG — presentation-layer tuning that must never affect simulation.
 *
 * Split from physicsConfig.js on purpose. Everything here is read by the render
 * loop (tweens, shake, hit-stop, squash) and is safe to change without touching
 * gameplay timing. Anything that changes where a body actually is belongs in
 * physicsConfig.js instead.
 *
 * `sim.timeScale` lives here because it is a feel knob (chunk 6's slow motion),
 * but PhysicsManager reads it to scale the accumulator, so it does affect how
 * many fixed steps run per frame — never the size of a step.
 */

export const FEEL_CONFIG = Object.freeze({
  /** Global simulation rate multiplier. 1 = real time. */
  SIM: Object.freeze({
    TIME_SCALE: 1,
    /** Minimum scale the slow-motion helper will ever apply. */
    MIN_SLOWMO_SCALE: 0.02,
  }),

  /** Camera trauma shake. Spec caps the offset at 11px. */
  SHAKE: Object.freeze({
    MAX_OFFSET_X: 11,
    MAX_OFFSET_Y: 11,
    DECAY_PER_SEC: 1.9,
    /** Frequency of the shake noise, in Hz. */
    FREQUENCY: 22,
  }),

  /** Freeze frames on impact. Durations are wall-clock, not simulated. */
  HIT_STOP: Object.freeze({
    LIGHT_MS: 34,
    HEAVY_MS: 70,
    KO_MS: 50,
    SCALE: 0.02,
  }),

  /** Momentary slow motion after a knockout. */
  SLOW_MO: Object.freeze({
    KO_SCALE: 0.18,
    KO_MS: 520,
    RESULT_SCALE: 0.5,
    RESULT_MS: 1250,
  }),

  /** Squash and stretch on fighters. Visual only — never writes to Matter. */
  SQUASH: Object.freeze({
    LAND_SCALE_X: 1.22,
    LAND_SCALE_Y: 0.78,
    JUMP_SCALE_X: 0.86,
    JUMP_SCALE_Y: 1.16,
    RECOVER_MS: 150,
    MAX_VELOCITY_REF: 16,
  }),

  /** Weapon and muzzle presentation. */
  WEAPON: Object.freeze({
    RECOIL_DEG: 9,
    RECOIL_RECOVER_MS: 90,
    MUZZLE_FLASH_MS: 60,
    TRACER_ALPHA: 0.35,
  }),

  /** Floating damage numbers. */
  DAMAGE_TEXT: Object.freeze({
    RISE_PX: 38,
    LIFE_MS: 620,
    CRIT_SCALE: 1.35,
  }),

  /** Round presentation pacing that is purely visual. */
  BANNER: Object.freeze({
    INTRO_SLIDE_MS: 180,
    FIGHT_FLASH_MS: 300,
    RESULT_HOLD_MS: 900,
  }),

  /**
   * Controllers. Acceleration and speed live in physicsConfig (they move
   * bodies); these are response curves the renderer smooths toward.
   */
  CONTROLLER: Object.freeze({
    /** How quickly the visual sprite catches up to the body, 0..1 per frame. */
    VISUAL_LERP: 0.55,
    /** Camera look-ahead toward the leader, in px. */
    LOOK_AHEAD_PX: 0,
  }),
});
