/**
 * PHYSICS CONFIG — single source of truth for Matter tuning.
 * Chunk 2 expands the material/constraint tables; the hooks already exist here.
 */

export const PHYSICS_CONFIG = Object.freeze({
  /**
   * Matter world gravity. Matter multiplies this by GRAVITY_SCALE (0.001),
   * so the effective acceleration is 1.55 * 0.001. Projectiles replicate
   * gravity manually, which is why the scale lives here as a shared constant.
   */
  GRAVITY_Y: 1.55,
  GRAVITY_SCALE: 0.001,

  /** Fixed simulation step. The accumulator in PhysicsManager never varies this. */
  FIXED_HZ: 60,
  FIXED_STEP_MS: 1000 / 60,
  /** Never simulate more than this many steps in one rendered frame (spiral-of-death guard). */
  MAX_STEPS_PER_FRAME: 4,
  /** Clamp a single rendered frame delta so tab-switching cannot explode the sim. */
  MAX_FRAME_DELTA_MS: 120,

  POSITION_ITERATIONS: 8,
  VELOCITY_ITERATIONS: 6,
  CONSTRAINT_ITERATIONS: 3,

  /** Beyond this |velocity| a body is clamped (runaway tunnelling guard). */
  VELOCITY_CLAMP: 42,
  ANGULAR_CLAMP: 0.85,

  /** Sleeping. */
  SLEEPING_ENABLED: true,
  SLEEP_THRESHOLD: 58,
});

/**
 * Collision categories (bitmask). Bodies store their category in
 * `body.collisionFilter.category` so CombatManager can resolve pairs by label
 * OR by mask, independent of Matter internals.
 */
export const COLLISION = Object.freeze({
  FIGHTER: 0x0001,
  TERRAIN: 0x0002,
  BLOCK: 0x0004,
  PROJECTILE: 0x0008,
  PROP: 0x0010,
  PICKUP: 0x0020,
  DEBRIS: 0x0040,
  SENSOR: 0x0080,
});

/** Default mask per category — everything collides with everything, except debris. */
export const COLLISION_MASKS = Object.freeze({
  FIGHTER: 0xffff & ~COLLISION.DEBRIS,
  TERRAIN: 0xffff & ~COLLISION.PICKUP,
  BLOCK: 0xffff & ~COLLISION.PICKUP,
  PROJECTILE: COLLISION.FIGHTER | COLLISION.BLOCK | COLLISION.TERRAIN | COLLISION.PROP,
  PROP: 0xffff & ~COLLISION.PICKUP,
  PICKUP: COLLISION.FIGHTER | COLLISION.TERRAIN | COLLISION.BLOCK,
  DEBRIS: COLLISION.TERRAIN | COLLISION.BLOCK | COLLISION.PROP,
  SENSOR: 0,
});

/**
 * Material profiles. `registerMaterialProfile` in PhysicsManager accepts new
 * entries at runtime, so Chunk 2/3 can add stone, marble, glass, rubber etc.
 * without touching fighter or combat code.
 */
export const MATERIALS = Object.freeze({
  wood: {
    label: 'wood',
    density: 0.0018,
    friction: 0.62,
    frictionStatic: 0.92,
    frictionAir: 0.012,
    restitution: 0.06,
    blockHp: 60,
    debrisTint: 0xa97b4b,
    hitSound: 'impact_wood',
  },
  ice: {
    label: 'ice',
    density: 0.0011,
    friction: 0.015,
    frictionStatic: 0.04,
    frictionAir: 0.006,
    restitution: 0.1,
    blockHp: 34,
    debrisTint: 0xb9e2f2,
    hitSound: 'impact_ice',
  },
  stone: {
    label: 'stone',
    density: 0.0034,
    friction: 0.78,
    frictionStatic: 1.0,
    frictionAir: 0.014,
    restitution: 0.02,
    blockHp: 120,
    debrisTint: 0x8b949a,
    hitSound: 'impact_stone',
  },
  steel: {
    label: 'steel',
    density: 0.0042,
    friction: 0.5,
    frictionStatic: 0.8,
    frictionAir: 0.01,
    restitution: 0.18,
    blockHp: 180,
    debrisTint: 0x6d7b82,
    hitSound: 'impact_stone',
  },
  sandbag: {
    label: 'sandbag',
    density: 0.0012,
    friction: 0.9,
    frictionStatic: 1.1,
    frictionAir: 0.03,
    restitution: 0.0,
    blockHp: 40,
    debrisTint: 0xb9a67c,
    hitSound: 'impact_wood',
  },
});

/** Fighter movement tuning — used by Fighter.js only. */
export const FIGHTER_PHYSICS = Object.freeze({
  WIDTH: 52,
  HEIGHT: 52,
  CHAMFER: 5,
  DENSITY: 0.0024,
  // The controller owns horizontal velocity, so the body itself has no
  // friction; ground feel comes from GROUND_ACCEL/GROUND_DECEL.
  FRICTION: 0,
  FRICTION_STATIC: 0,
  FRICTION_AIR: 0.018,
  RESTITUTION: 0.02,

  MAX_RUN_SPEED: 5.2,
  GROUND_ACCEL: 0.95,
  AIR_ACCEL: 0.5,
  GROUND_DECEL: 1.35,
  AIR_DECEL: 0.16,

  JUMP_VELOCITY: -12.4,
  JUMP_CUT_MULT: 0.42,
  COYOTE_MS: 95,
  JUMP_BUFFER_MS: 110,
  GROUND_PROBE: 6,

  DASH_VELOCITY: 13.2,
  DASH_MS: 145,
  DASH_COOLDOWN_MS: 620,
  DASH_GRAVITY_SCALE: 0.22,

  CROUCH_SCALE: 0.9,
  MAX_FALL_SPEED: 20,
});
