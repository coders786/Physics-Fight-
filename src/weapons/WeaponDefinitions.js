/**
 * WEAPON DEFINITIONS — the master table (spec 3.4).
 *
 * Every number a designer might tune lives here and nowhere else. Behaviours
 * read these fields; they never hardcode a value.
 *
 * Field glossary
 *   behavior       strategy key in WeaponBehaviors.js
 *   class          precision | control | heavy (spec 3.8)
 *   power          1..5 rating used for fair pairing (spec 3.8)
 *   damage         base damage per hit
 *   cooldownMs     minimum time between shots
 *   ammo           shots before a reload; null = unlimited
 *   reloadMs       reload duration
 *   velocity       projectile speed, px/step
 *   maxVelocity    accelerating projectiles only
 *   accel          per-step acceleration
 *   recoil         impulse applied to the shooter along the aim, px/step
 *   knockback      base knockback magnitude for the composer, px/step
 *   structuralDamage  structural damage per hit (chunk 4 consumes it)
 *   launchElevationDeg  extra upward angle the weapon always adds
 *   spreadDeg / spreadMaxDeg / spreadShots / spreadRecoverMs  spray control
 *
 * Units are px/step at 60 Hz and milliseconds for time.
 */
export const WEAPONS = Object.freeze({
  /* ================= PRECISION (spec 3.4, 3.5) ================= */

  handgun: {
    id: 'handgun',
    name: 'HANDGUN',
    short: 'HG',
    behavior: 'bullet',
    class: 'precision',
    power: 2,
    damage: 9,
    cooldownMs: 280,
    ammo: 10,
    reloadMs: 1100,
    velocity: 26,
    maxVelocity: 26,
    bullet: true,
    spreadDeg: 1.0,
    recoil: 0.6,
    knockback: 3.0,
    structuralDamage: 5,
    launchElevationDeg: 0,
    /** Holding fire repeats at the cooldown (spec 3.5). */
    autoFire: true,
    projectile: { radius: 3, texture: 'proj_bullet', lifeMs: 1800, gravityScale: 0 },
    tracer: { enabled: true, alpha: 0.32, width: 2 },
    colour: 0xe8b64a,
    activity: 'ammo',
  },

  smg: {
    id: 'smg',
    name: 'SUB MACHINE GUN',
    short: 'SMG',
    behavior: 'spray',
    class: 'precision',
    power: 3,
    damage: 4,
    cooldownMs: 75,
    ammo: 28,
    reloadMs: 1400,
    velocity: 24,
    maxVelocity: 24,
    bullet: true,
    /** Spread grows from 4 to 9 degrees over 12 shots, recovering in 0.4 s. */
    spreadDeg: 4,
    spreadMaxDeg: 9,
    spreadShots: 12,
    spreadRecoverMs: 400,
    recoil: 0.35,
    /** Caps the accumulated kick at roughly one tile of drift on wood. */
    recoilCap: 2.1,
    knockback: 1.2,
    structuralDamage: 2,
    launchElevationDeg: 0,
    autoFire: true,
    projectile: { radius: 2.6, texture: 'proj_bullet', lifeMs: 1500, gravityScale: 0 },
    tracer: { enabled: true, alpha: 0.2, width: 1.5 },
    colour: 0xd9c27a,
    activity: 'ammo',
  },

  sniper: {
    id: 'sniper',
    name: 'SNIPER RIFLE',
    short: 'SNP',
    behavior: 'bullet',
    class: 'precision',
    power: 4,
    damage: 38,
    cooldownMs: 1500,
    ammo: 3,
    reloadMs: 2000,
    /** 60 px/step is above the 20 px no-CCD threshold: swept ray only. */
    velocity: 60,
    maxVelocity: 60,
    bullet: true,
    spreadDeg: 0,
    recoil: 5.5,
    knockback: 10,
    structuralDamage: 22,
    launchElevationDeg: 0,
    autoFire: false,
    /** Passes through the first wood/ice tile at half damage; stone stops it. */
    pierceTerrain: 1,
    pierceDamageMult: 0.5,
    projectile: { radius: 3.5, texture: 'proj_bullet', lifeMs: 2400, gravityScale: 0 },
    tracer: { enabled: true, alpha: 0.5, width: 3 },
    colour: 0xf0e6c8,
    activity: 'ammo',
  },

  laser: {
    id: 'laser',
    name: 'LASER CANNON',
    short: 'LSR',
    behavior: 'chargeBeam',
    class: 'precision',
    power: 4,
    /** 30 total: 5 ticks of 6. */
    damage: 30,
    ticks: 5,
    cooldownMs: 1800,
    ammo: null,
    reloadMs: 0,
    /** Movement slows to 60% while charging. */
    chargeMs: 800,
    chargeMoveScale: 0.6,
    /** Releasing early cancels and costs this. */
    cancelCooldownMs: 400,
    /** Beam lives this long and pierces fighters. */
    beamMs: 250,
    /** Cuts through up to 3 tiles, losing 30% damage each. */
    pierceTiles: 3,
    pierceDamageMult: 0.7,
    recoil: 4.0,
    knockback: 6,
    structuralDamage: 18,
    launchElevationDeg: 0,
    colour: 0x63e6f2,
    activity: 'charge',
  },

  /* ================= CONTROL (spec 3.4, 3.5) ================= */

  staff: {
    id: 'staff',
    name: 'CRYSTAL STAFF',
    short: 'STF',
    behavior: 'pushBeam',
    class: 'control',
    power: 3,
    /** 27 max: 9 ticks of 3. */
    damage: 27,
    ticks: 9,
    cooldownMs: 1200,
    ammo: null,
    reloadMs: 0,
    beamMs: 450,
    recoil: 1.2,
    /** Pushes rather than launches: 1.1 per tick, up to 9 ticks. */
    knockback: 1.1,
    /** Extra push velocity applied to heavy bodies per tick. */
    pushImpulse: 0.55,
    structuralDamage: 3,
    launchElevationDeg: 0,
    /** Stops at the first solid thing. */
    pierceTiles: 0,
    colour: 0x9fe8f5,
    activity: 'cooldown',
  },

  flamethrower: {
    id: 'flamethrower',
    name: 'FLAMETHROWER',
    short: 'FLM',
    behavior: 'cone',
    class: 'control',
    power: 3,
    damage: 1.5,
    tickMs: 50,
    cooldownMs: 0,
    ammo: null,
    reloadMs: 0,
    /** 150 px cone, 18 degree half-angle. */
    rangePx: 150,
    halfAngleDeg: 18,
    recoil: 0.1,
    knockback: 0.25,
    /** A slight upward push keeps burning targets hopping. */
    knockbackLift: 0.2,
    structuralDamage: 4,
    /** Flame stream inherits 50% of the shooter's velocity. */
    inheritVelocity: 0.5,
    /** 3.0 s of fuel; a full tank refills over 4.2 s of not firing. */
    fuelMs: 3000,
    fuelRegenMs: 4200,
    launchElevationDeg: 0,
    colour: 0xf2a23c,
    activity: 'fuel',
  },

  rocket: {
    id: 'rocket',
    name: 'ROCKET LAUNCHER',
    short: 'RKT',
    behavior: 'rocket',
    class: 'heavy',
    power: 4,
    damage: 34,
    /** Radial damage falls linearly to `edgeDamage` at `blastRadius`. */
    edgeDamage: 8,
    blastRadius: 120,
    cooldownMs: 1600,
    ammo: null,
    reloadMs: 0,
    velocity: 11,
    maxVelocity: 19,
    accel: 0.5,
    recoil: 4.5,
    knockback: 13,
    structuralDamage: 55,
    /** The shooter takes 60% damage and full knockback from their own blast. */
    selfDamageScale: 0.6,
    launchElevationDeg: 0,
    autoFire: false,
    projectile: { radius: 7, texture: 'proj_rocket', lifeMs: 2200, gravityScale: 0 },
    colour: 0xc0503f,
    activity: 'cooldown',
  },

  piano: {
    id: 'piano',
    name: 'GRAND PIANO LAUNCHER',
    short: 'PNO',
    behavior: 'heavyBody',
    class: 'heavy',
    power: 5,
    /** Damage comes entirely from the chunk 2 impact formula. */
    damage: 0,
    cooldownMs: 3200,
    ammo: null,
    reloadMs: 0,
    /** Launches the mass-90 piano preset; 2 may exist on the field. */
    preset: 'piano',
    maxOnField: 2,
    velocity: 12,
    launchElevationDeg: 38,
    spin: 0.03,
    recoil: 7.0,
    knockback: 0,
    structuralDamage: 0,
    autoFire: false,
    colour: 0x2b3033,
    activity: 'cooldown',
  },

  boulder: {
    id: 'boulder',
    name: 'BOULDER CANNON',
    short: 'BLD',
    behavior: 'heavyBody',
    class: 'heavy',
    power: 4,
    damage: 0,
    cooldownMs: 2400,
    ammo: null,
    reloadMs: 0,
    preset: 'boulder',
    maxOnField: 3,
    velocity: 14,
    launchElevationDeg: 18,
    spin: 0.01,
    recoil: 5.0,
    knockback: 0,
    structuralDamage: 0,
    autoFire: false,
    colour: 0x8c9399,
    activity: 'cooldown',
  },

  plasma: {
    id: 'plasma',
    name: 'BOUNCY PLASMA',
    short: 'PLS',
    behavior: 'bouncer',
    class: 'control',
    power: 3,
    damage: 11,
    /** Each bounce loses 15% damage. */
    bounceDamageMult: 0.85,
    cooldownMs: 520,
    ammo: null,
    reloadMs: 0,
    /** 4 orbs may be alive at once. */
    maxOnField: 4,
    velocity: 15,
    maxBounces: 6,
    lifeMs: 3500,
    restitution: 0.92,
    /** Each bounce deviates by a seeded 0..6 degrees. */
    bounceDeviationDeg: 6,
    recoil: 0.8,
    knockback: 4.5,
    structuralDamage: 4,
    /** After its first bounce it can hit its owner. */
    hitsOwnerAfterBounce: true,
    launchElevationDeg: 0,
    autoFire: true,
    projectile: { radius: 11, texture: 'proj_plasma', lifeMs: 3500, gravityScale: 0 },
    colour: 0xb6f23c,
    activity: 'cooldown',
  },

  cage: {
    id: 'cage',
    name: 'CAGE LAUNCHER',
    short: 'CGE',
    behavior: 'cageShell',
    class: 'control',
    power: 3,
    damage: 5,
    cooldownMs: 3000,
    ammo: null,
    reloadMs: 0,
    velocity: 13,
    launchElevationDeg: 20,
    recoil: 1.5,
    knockback: 2,
    structuralDamage: 6,
    autoFire: false,
    projectile: { radius: 8, texture: 'proj_cage', lifeMs: 4000, gravityScale: 1 },
    colour: 0xa9764a,
    activity: 'cooldown',
  },

  jetArrow: {
    id: 'jetArrow',
    name: 'JET ARROW',
    short: 'JET',
    behavior: 'selfPropel',
    class: 'control',
    power: 4,
    /** 24 on ram. */
    damage: 24,
    cooldownMs: 2200,
    ammo: null,
    reloadMs: 0,
    /** The weapon is the shooter: 21 px/step for 21 steps. */
    velocity: 21,
    steps: 21,
    /** Steering reduced to 20% during flight. */
    steerScale: 0.2,
    recoil: 0,
    knockback: 12,
    structuralDamage: 30,
    /** Hitting terrain bounces the rider back at 6 px/step with a stumble. */
    bounceBackSpeed: 6,
    bounceStumbleMs: 250,
    launchElevationDeg: 0,
    autoFire: false,
    colour: 0x63e6f2,
    activity: 'cooldown',
  },
});

/** All weapon ids in table order. */
export const WEAPON_IDS = Object.freeze(Object.keys(WEAPONS));

/**
 * Legacy alias kept because the round manager and tests referenced a
 * "rotation" in chunk 1. Assignment is now a per-player shuffle bag; this is
 * the full table so nothing silently only cycles a subset.
 */
export const WEAPON_ROTATION = WEAPON_IDS;

/** Lookup with a safe fallback (never returns undefined). */
export function getWeapon(id) {
  return WEAPONS[id] ?? WEAPONS.handgun;
}

/**
 * The weapon that appears in round 1 of every match.
 * Round 1 is the Flat Wood Deck and a mirror handgun duel (spec 1.11 / 6.7).
 */
export const ROUND_ONE_WEAPON = 'handgun';
