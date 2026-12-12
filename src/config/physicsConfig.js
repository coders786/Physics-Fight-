/**
 * PHYSICS CONFIG — single source of truth for Matter tuning.
 * Chunk 2 expands the material/constraint tables; the hooks already exist here.
 */

export const PHYSICS_CONFIG = Object.freeze({
  /**
   * Matter world gravity: 0.55 px/step^2 downward (Chunk 2 spec 2.2), so a full
   * jump lasts about 0.7s and heavy objects fall with visible weight.
   *
   * Matter multiplies this by GRAVITY_SCALE (0.001) internally, so the engine
   * value stays 0.55 and `GRAVITY_PER_STEP` is the number gameplay code reasons
   * about (slope acceleration, projectile replication, impact maths).
   */
  /**
   * Engine gravity value written into the Phaser/Matter config.
   *
   * Matter integrates gravity as `acceleration * delta^2 * gravityScale`, so a
   * literal 0.55 with a 16.667 ms fixed step produces only 0.153 px/step^2.
   * This value is pre-multiplied by 1 / (delta^2 * scale) so one step of falling
   * really is 0.55 px/step^2, as the spec requires.
   */
  GRAVITY_Y: 0.55 / (16.666 * 16.666 * 0.001),
  GRAVITY_SCALE: 0.001,
  /** Gravity in px/step^2 — the figure the spec and gameplay code use. */
  GRAVITY_PER_STEP: 0.55,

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

  /** Global speed clamp applied to every dynamic body after each step (2.2). */
  VELOCITY_CLAMP: 28,
  ANGULAR_CLAMP: 0.6,

  /** Sleeping: resting crates/tiles/boulders cost nothing (2.2). */
  SLEEPING_ENABLED: true,
  /** Steps at rest before a body sleeps (~45 steps = 0.75s). */
  SLEEP_THRESHOLD: 45,

  /** Hard cap on dynamic bodies. Oldest debris is recycled first (2.2). */
  DYNAMIC_BODY_BUDGET: 90,

  /** Bodies are removed outside this box (world bounds are disabled). */
  REMOVE_BELOW_Y: 900,
  REMOVE_LEFT_X: -300,
  REMOVE_RIGHT_X: 1580,

  /** Matter is not CCD: anything faster than this must be a swept ray (2.10). */
  SWEPT_THRESHOLD: 20,
});

/**
 * Collision categories (bitmask). Bodies store their category in
 * `body.collisionFilter.category` so CombatManager can resolve pairs by label
 * OR by mask, independent of Matter internals.
 */
export const COLLISION = Object.freeze({
  FIGHTER: 0x0001,
  TERRAIN: 0x0002,
  /** Crates, boulders, pianos, loose tiles, bridge planks (2.3). */
  HEAVY: 0x0004,
  PROJECTILE: 0x0008,
  DEBRIS: 0x0010,
  PICKUP: 0x0020,
  /** Struts and truss members; sensors damaged by overlap, collide with nothing. */
  LATTICE: 0x0040,
  /** Cage walls (chunk 3). */
  CAGE: 0x0080,
  /** Foot sensors, blast queries. */
  SENSOR: 0x0100,
  /**
   * Destructible arena tiles. Kept distinct from TERRAIN so a broken tile can be
   * filtered out of ground probes without also filtering the floor.
   */
  BLOCK: 0x0200,
  /**
   * Alias for HEAVY. Existing systems tag bodies `ffKind = 'prop'` and look up
   * COLLISION.PROP; keeping the alias avoids a rename rippling through arena,
   * projectile and destruction code. It is the SAME bit as HEAVY — there is no
   * separate prop category in the spec's table.
   */
  PROP: 0x0004,
});

/**
 * Collision masks — transcribed directly from the spec 2.3 table.
 *
 * Matter requires BOTH bodies to accept the pair (A.mask & B.category and
 * B.mask & A.category), so each row is written out explicitly rather than being
 * derived. That makes the table auditable against the spec line by line.
 */
export const COLLISION_MASKS = Object.freeze({
  // TERRAIN: FIGHTER, HEAVY, PROJECTILE, DEBRIS, PICKUP, CAGE
  TERRAIN:
    COLLISION.FIGHTER |
    COLLISION.HEAVY |
    COLLISION.PROJECTILE |
    COLLISION.DEBRIS |
    COLLISION.PICKUP |
    COLLISION.CAGE,

  // FIGHTER: TERRAIN, HEAVY, PROJECTILE, CAGE, other FIGHTER
  FIGHTER:
    COLLISION.TERRAIN |
    COLLISION.HEAVY |
    COLLISION.PROJECTILE |
    COLLISION.CAGE |
    COLLISION.FIGHTER |
    COLLISION.BLOCK,

  // HEAVY: TERRAIN, FIGHTER, HEAVY, PROJECTILE, CAGE
  HEAVY:
    COLLISION.TERRAIN |
    COLLISION.FIGHTER |
    COLLISION.HEAVY |
    COLLISION.PROJECTILE |
    COLLISION.CAGE |
    COLLISION.BLOCK,

  // PROJECTILE: TERRAIN, FIGHTER, HEAVY, CAGE
  PROJECTILE: COLLISION.TERRAIN | COLLISION.FIGHTER | COLLISION.HEAVY | COLLISION.CAGE,

  // DEBRIS: TERRAIN only. It is there to be seen, not to interfere.
  DEBRIS: COLLISION.TERRAIN,

  // PICKUP: TERRAIN, plus an overlap sensor against FIGHTER.
  PICKUP: COLLISION.TERRAIN | COLLISION.FIGHTER,

  // LATTICE: collides with nothing; damaged by overlap queries.
  LATTICE: 0,

  // CAGE: TERRAIN, FIGHTER, HEAVY, PROJECTILE
  CAGE: COLLISION.TERRAIN | COLLISION.FIGHTER | COLLISION.HEAVY | COLLISION.PROJECTILE,

  // SENSOR: query only.
  SENSOR: 0,

  // Destructible arena tiles behave like terrain but stay separately filterable.
  BLOCK:
    COLLISION.FIGHTER |
    COLLISION.HEAVY |
    COLLISION.PROJECTILE |
    COLLISION.DEBRIS |
    COLLISION.PICKUP |
    COLLISION.CAGE,
});

/**
 * Material profiles. `registerMaterialProfile` in PhysicsManager accepts new
 * entries at runtime, so Chunk 2/3 can add stone, marble, glass, rubber etc.
 * without touching fighter or combat code.
 */
/**
 * Material physics (spec 2.4).
 *
 * Two halves, deliberately in one row so they cannot drift apart:
 *   - body properties   used by Matter for objects resting, sliding, bouncing
 *   - controller multipliers  used by the fighter controller while standing on it
 *
 * The fighter reads the material of the body under its foot sensor every step.
 * `runAccel`/`stopDecel`/`maxSpeed` are MULTIPLIERS applied to the base fighter
 * tuning in FIGHTER_PHYSICS, not absolute values.
 */
export const MATERIALS = Object.freeze({
  wood: {
    label: 'wood',
    density: 0.0018,
    // Matter body properties
    friction: 0.55,
    frictionStatic: 0.92,
    frictionAir: 0.012,
    restitution: 0.12,
    // Controller multipliers
    runAccel: 1.0,
    stopDecel: 1.0,
    maxSpeed: 1.0,
    // Destruction
    blockHp: 60,
    debrisTint: 0xa97b4b,
    hitSound: 'impact_wood',
  },
  ice: {
    label: 'ice',
    density: 0.0011,
    friction: 0.03,
    frictionStatic: 0.04,
    frictionAir: 0.006,
    restitution: 0.1,
    // Sliding: accel and stop are crippled, top speed is unchanged. Releasing
    // the key from full speed coasts about 4 tiles.
    runAccel: 0.55,
    stopDecel: 0.12,
    maxSpeed: 1.0,
    blockHp: 34,
    debrisTint: 0xb9e2f2,
    hitSound: 'impact_ice',
  },
  snow: {
    label: 'snow',
    density: 0.0014,
    friction: 0.8,
    frictionStatic: 1.05,
    frictionAir: 0.02,
    restitution: 0.02,
    // Grippy and slightly slow: the safe place to stand next to ice.
    runAccel: 0.8,
    stopDecel: 1.4,
    maxSpeed: 0.85,
    blockHp: 44,
    debrisTint: 0xd8e4ea,
    hitSound: 'impact_wood',
  },
  stone: {
    label: 'stone',
    density: 0.0034,
    friction: 0.85,
    frictionStatic: 1.0,
    frictionAir: 0.014,
    restitution: 0.05,
    // Dense and dead. Objects land on it and stay.
    runAccel: 1.0,
    stopDecel: 1.15,
    maxSpeed: 1.0,
    blockHp: 120,
    debrisTint: 0x8b949a,
    hitSound: 'impact_stone',
  },
  metal: {
    label: 'metal',
    density: 0.0042,
    friction: 0.4,
    frictionStatic: 0.8,
    frictionAir: 0.01,
    restitution: 0.25,
    // Weapon parts, joint plates, debris plates; rings and skips.
    runAccel: 1.0,
    stopDecel: 1.0,
    maxSpeed: 1.0,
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
    runAccel: 0.75,
    stopDecel: 1.5,
    maxSpeed: 0.8,
    blockHp: 40,
    debrisTint: 0xb9a67c,
    hitSound: 'impact_wood',
  },
});

/** Material used when a body carries no `ffMaterial` tag. */
export const DEFAULT_MATERIAL = 'wood';


/** Fighter movement tuning — used by Fighter.js only. */
/**
 * Fighter body + controller tuning (spec 2.5 - 2.8).
 *
 * EVERY timing value is in fixed STEPS, not milliseconds. Gameplay timing is
 * counted in simulation steps so jump height, dash length and cooldowns are
 * identical at 30, 60 and 144 FPS (acceptance test 4). Convert with
 * `steps * (1000/60)` only when displaying to a human.
 */
export const FIGHTER_PHYSICS = Object.freeze({
  /**
   * Jet Arrow flight (spec 3.5): gravity is suspended for the 21-step flight
   * and steering is cut to a 20% allowance, so the shot reads as a committed
   * charge rather than free flight.
   */
  JET_STEER_SCALE: 0.2,
  JET_STEER_ACCEL: 0.12,
  JET_MAX_SPEED: 24,
  /**
   * Absolute recoil ceiling in px/step. Weapons may ask for less; none may
   * push a shooter faster than this, which is what keeps a 28-round magazine
   * at roughly one tile of drift instead of a full-arena slide.
   */
  RECOIL_MAX_SPEED: 3.6,
  // ---- Body (2.5) ----
  WIDTH: 52,
  HEIGHT: 52,
  CHAMFER: 5,
  MASS: 10,
  // The controller owns horizontal motion: the body itself has no friction and
  // no restitution. Ground feel comes from the accelerations below.
  FRICTION: 0,
  FRICTION_STATIC: 0,
  FRICTION_AIR: 0,
  RESTITUTION: 0,

  // ---- Horizontal movement (2.5) ----
  /** 312 px/s: crosses the arena in about 4s. */
  MAX_RUN_SPEED: 5.2,
  /** Full speed from rest in 8 steps. */
  GROUND_ACCEL: 0.65,
  /** Reversing feels sharper than starting. */
  TURN_ACCEL: 0.9,
  /** Stops in about 10 steps on wood. */
  GROUND_DECEL: 0.5,
  /** Real air steering, weaker than ground. */
  AIR_ACCEL: 0.38,
  /** Momentum preserved in the air, not frozen. */
  AIR_DRAG: 0.985,

  // ---- Jump (2.5, 2.6) ----
  /** Apex about 140px: clears 2 tiles with margin. */
  JUMP_VELOCITY: -12.4,
  /**
   * Releasing jump clamps vy to this: a tap clears exactly 1 tile (58px).
   * -6.5 measures a 55-58px tap peak while a full hold still reaches 135px
   * (2.3 tiles), so the short hop and the 2-tile jump stay clearly distinct.
   */
  JUMP_CUT_VELOCITY: -6.5,
  /** Fall gravity multiplier once descending. */
  FALL_GRAVITY_MULT: 1.35,
  /** Apex hang: reduced gravity near the top while jump is held. */
  APEX_GRAVITY_MULT: 0.6,
  APEX_VELOCITY_WINDOW: 1.5,
  /** Terminal fall speed: readable falls, no tunnelling. */
  MAX_FALL_SPEED: 16,

  // ---- Jump reliability (2.6) ----
  /** Ground jump allowed for 6 steps after leaving a ledge. */
  COYOTE_STEPS: 6,
  /** Jump pressed up to 7 steps before landing fires on the landing step. */
  JUMP_BUFFER_STEPS: 7,
  /** Head clipping a tile corner by this much nudges sideways instead. */
  CORNER_CORRECTION_PX: 6,
  /** Feet missing a ledge top by this much are lifted onto it. */
  LEDGE_FORGIVENESS_PX: 6,
  /** A surface is ground when its normal is within this many degrees of up. */
  GROUND_NORMAL_DEG: 50,
  /** Foot sensor thickness/probe distance. */
  FOOT_SENSOR_WIDTH: 44,
  FOOT_SENSOR_HEIGHT: 6,
  /** How far past the feet the ground ray reaches, in px. */
  FOOT_PROBE_PX: 7,

  // ---- Dash (2.7) ----
  /** 15 px/step for 9 steps = 135px, about 2.3 tiles. */
  DASH_SPEED: 15,
  DASH_STEPS: 9,
  /** Keep 55% of dash speed on exit, capped at 8 px/step. */
  DASH_EXIT_MULT: 0.55,
  DASH_EXIT_CAP: 8,
  /** 1.6s cooldown, starting when the dash ends. Refills in the air. */
  DASH_COOLDOWN_STEPS: 96,
  /** Steps 1-6 ignore light projectiles only (not explosions or heavy bodies). */
  DASH_LIGHT_IFRAME_STEPS: 6,
  /** Dash direction snap: 8-way from held keys. */
  DASH_AIM_SNAP: true,

  // ---- Knockback / tumble (2.8) ----
  /** Knockback grows by up to 60% as the target approaches 0 HP. */
  KNOCKBACK_HP_SCALE: 0.6,
  /** Fraction of the knockback vector aimed straight up when grounded. */
  KNOCKBACK_LIFT: 0.2,
  /** newVelocity = current * COMPOSE + knockbackVector. */
  KNOCKBACK_COMPOSE: 0.35,
  /** Held direction rotates the launch by up to this many degrees. */
  KNOCKBACK_DI_DEG: 12,
  /** Above this magnitude the fighter TUMBLES. */
  TUMBLE_THRESHOLD: 9,
  /** Tumble lasts min(600ms, magnitude * 40ms). */
  TUMBLE_MAX_STEPS: 36,
  TUMBLE_MS_PER_UNIT: 40,
  /** Air acceleration multiplier while tumbling. */
  TUMBLE_AIR_ACCEL_MULT: 0.7,
  /** A new tumble cannot start within 300ms (18 steps) of the last ending. */
  TUMBLE_LOCKOUT_STEPS: 18,
  /** Hits between these magnitudes cause a stumble instead. */
  STUMBLE_MIN: 4,
  STUMBLE_MAX: 9,
  STUMBLE_STEPS: 9,
  /** Run acceleration multiplier while stumbling. */
  STUMBLE_ACCEL_MULT: 0.5,

  // ---- Interaction with heavy bodies (2.9) ----
  /** Push force scale: 10 / (10 + objectMass). */
  PUSH_MASS_REF: 10,
  /** Impact damage: clamp((relSpeed - 4) * mass * 0.11, 0, 70). */
  IMPACT_MIN_SPEED: 4,
  IMPACT_MASS_SCALE: 0.11,
  IMPACT_MAX_DAMAGE: 70,
  /** Same body cannot damage the same fighter again for 350ms (21 steps). */
  PAIR_HIT_COOLDOWN_STEPS: 21,
  /** Overlap deeper than this for CRUSH_STEPS takes crush damage. */
  CRUSH_OVERLAP_PX: 10,
  CRUSH_STEPS: 3,
  CRUSH_DAMAGE_PER_SEC: 25,
  /** An object remembers its launcher for 4s (240 steps). */
  OWNER_CREDIT_STEPS: 240,

  // ---- Slope (2.4) ----
  /** Downhill acceleration on a slope: gravity * sin(angle). */
  SLOPE_GRAVITY: 0.55,

  CROUCH_SCALE: 0.45,
});


/**
 * Explicit mass table (spec 2.9).
 *
 * Mass is NEVER derived from area x default density — that is how a boulder ends
 * up lighter than a crate because its sprite is a different size. Every physical
 * object declares its preset here and `PhysicalObject` applies it.
 *
 * `collider` describes the Matter shape, `restitution` its bounciness.
 */
export const OBJECT_MASSES = Object.freeze({
  fighter: { mass: 10, collider: '52x52 chamfered box', restitution: 0 },

  smallCrate: { mass: 4, collider: '36x36 box', restitution: 0.15, material: 'wood' },
  largeCrate: { mass: 9, collider: '58x58 box', restitution: 0.12, material: 'wood' },

  looseWoodTile: { mass: 9, collider: '58x58 box', restitution: 0.12, material: 'wood' },
  looseIceTile: { mass: 8, collider: '58x58 box', restitution: 0.1, material: 'ice' },
  looseStoneTile: { mass: 22, collider: '58x58 box', restitution: 0.05, material: 'stone' },

  bridgePlankWood: { mass: 5, collider: '58x20 box', restitution: 0.1, material: 'wood' },
  bridgePlankIce: { mass: 4.5, collider: '58x20 box', restitution: 0.1, material: 'ice' },

  /** Irregular 9-sided polygon, radius ~30. Angular damping keeps it rolling. */
  boulder: {
    mass: 45,
    collider: '9-sided polygon r30',
    restitution: 0.08,
    material: 'stone',
    frictionAir: 0.004,
    angularDamping: 0.01,
  },

  /** Compound body: slab + lid + three legs, about 96x62. Lands and stays. */
  piano: {
    mass: 90,
    collider: 'compound 96x62',
    restitution: 0.03,
    material: 'wood',
    frictionAir: 0.01,
    angularDamping: 0.04,
  },

  /** Four thin walls, built in chunk 3. */
  cage: { mass: 12, collider: 'four thin walls', restitution: 0.1, material: 'metal' },
});

/** Look up an object preset, falling back to the small crate. */
export function getObjectPreset(name) {
  return OBJECT_MASSES[name] ?? OBJECT_MASSES.smallCrate;
}
