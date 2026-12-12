import { degToRad } from '../utils/MathUtils.js';

/**
 * WEAPON BEHAVIOURS — the 10 strategies of spec 3.2.
 *
 * A behaviour is a pure decision function. It receives the live weapon state
 * and returns either `null` (the trigger was withheld) or a descriptor:
 *
 *   {
 *     shots?:   [{ angle, speed, damage, knockback, projectile, ... }],
 *     bodies?:  [{ preset, angle, speed, spin, maxOnField }],   // heavyBody
 *     direct?:  (systems) => void,                              // chargeBeam etc.
 *     consumedAmmo, recoil, shake, hitStopMs, jitterDeg
 *   }
 *
 * Behaviours NEVER write HP, never tick a cooldown, and never touch a spawn
 * position: WeaponManager owns all four. That is what makes "no weapon fires
 * without its rule" checkable in one place.
 */

const TAU = Math.PI * 2;

function rngSigned(rng) {
  // 0..1 -> -1..1
  return rng() * 2 - 1;
}

/**
 * Shared projectile descriptor builder.
 *
 * `bullet` is declared on the WEAPON (spec 3.4: "the dependable baseline ...
 * light rounds pass over crates"), not inside `projectile`, so it must be
 * read from the weapon too. Missing that made every bullet weapon — handgun,
 * SMG, sniper — stop dead on the first crate it met.
 */
function projectileFor(weapon, overrides = {}) {
  const p = weapon.projectile ?? {};
  return {
    radius: p.radius ?? 4,
    gravityScale: p.gravityScale ?? 0,
    restitution: p.restitution ?? 0.2,
    frictionAir: p.frictionAir ?? 0.005,
    lifeMs: p.lifeMs ?? 1500,
    texture: p.texture ?? 'proj_bullet',
    bullet: p.bullet ?? !!weapon.bullet,
    explodeOnImpact: !!p.explodeOnImpact,
    ...overrides,
  };
}

/** Build one shot descriptor from a weapon definition. */
export function buildShot(weapon, angle, overrides = {}) {
  return {
    angle,
    speed: weapon.velocity,
    maxSpeed: weapon.maxVelocity ?? weapon.velocity,
    accel: weapon.accel ?? 0,
    damage: weapon.damage,
    knockback: weapon.knockback,
    structuralDamage: weapon.structuralDamage ?? 0,
    launchElevationDeg: weapon.launchElevationDeg ?? 0,
    projectile: projectileFor(weapon),
    explosion: weapon.explosion ?? null,
    weaponId: weapon.id,
    tracer: weapon.tracer ?? null,
    ...overrides,
  };
}

/* ==================================================================== */
/*  1. bullet — handgun, sniper                                          */
/* ==================================================================== */

function bullet(ctx) {
  const { weapon, aim, rng, state } = ctx;
  if (!aim.canFire) return null;
  // Sniper has pin-point accuracy; handgun has a 1-deg wobble.
  const spread = weapon.spreadDeg ?? 0;
  const angle = aim.angle + degToRad(rngSigned(rng) * spread * 0.5);
  const shot = buildShot(weapon, angle);
  if (weapon.pierceTerrain) {
    shot.pierceTerrain = weapon.pierceTerrain;
    shot.pierceDamageMult = weapon.pierceDamageMult ?? 0.5;
  }
  if (state) state.spreadHeat = 0;
  return {
    shots: [shot],
    consumedAmmo: 1,
    recoil: { x: -Math.cos(angle) * weapon.recoil, y: -Math.sin(angle) * weapon.recoil },
    shake: weapon.class === 'precision' && weapon.damage >= 30 ? 5 : 1,
    hitStopMs: weapon.damage >= 30 ? 26 : 8,
    jitterDeg: weapon.class === 'precision' && weapon.damage >= 30 ? 6 : 2,
  };
}

/* ==================================================================== */
/*  2. spray — SMG, growing cone that recovers                           */
/* ==================================================================== */

function spray(ctx) {
  const { weapon, aim, rng, state } = ctx;
  if (!aim.canFire) return null;
  const heat = state?.spreadHeat ?? 0;
  const spread = (weapon.spreadDeg ?? 4) + ((weapon.spreadMaxDeg ?? 9) - (weapon.spreadDeg ?? 4)) * heat;
  const angle = aim.angle + degToRad(rngSigned(rng) * spread * 0.5);
  return {
    shots: [buildShot(weapon, angle)],
    consumedAmmo: 1,
    recoil: { x: -Math.cos(angle) * weapon.recoil, y: -Math.sin(angle) * weapon.recoil },
    shake: 0.7,
    hitStopMs: 3,
    jitterDeg: 1.6,
  };
}

/* ==================================================================== */
/*  3. chargeBeam — laser                                                */
/*     The beam itself is fired by WeaponManager once the charge fills.   */
/*     This function describes the shot for the record/HUD.               */
/* ==================================================================== */

function chargeBeam(ctx) {
  const { weapon, aim } = ctx;
  if (!aim.canFire) return null;
  return {
    shots: [],
    consumedAmmo: 0,
    recoil: { x: -Math.cos(aim.angle) * weapon.recoil, y: -Math.sin(aim.angle) * weapon.recoil },
    shake: 3,
    hitStopMs: 20,
  };
}

/* ==================================================================== */
/*  4. pushBeam — staff                                                  */
/* ==================================================================== */

function pushBeam(ctx) {
  const { weapon, aim } = ctx;
  if (!aim.canFire) return null;
  return {
    shots: [],
    consumedAmmo: 0,
    recoil: { x: -Math.cos(aim.angle) * weapon.recoil, y: -Math.sin(aim.angle) * weapon.recoil },
    shake: 1.4,
    hitStopMs: 6,
  };
}

/* ==================================================================== */
/*  5. cone — flamethrower (sustained, one tick per call)                 */
/* ==================================================================== */

function cone(ctx) {
  const { weapon, aim, state } = ctx;
  if (!aim.canFire) return null;
  if ((state?.fuelMs ?? 0) <= 0) return null;
  return {
    shots: [],
    consumedAmmo: 0,
    recoil: { x: -Math.cos(aim.angle) * weapon.recoil, y: 0 },
    shake: 0.25,
    hitStopMs: 0,
  };
}

/* ==================================================================== */
/*  6. rocket — accelerating rocket with a radial blast                  */
/* ==================================================================== */

function rocket(ctx) {
  const { weapon, aim, rng } = ctx;
  if (!aim.canFire) return null;
  const angle = aim.angle + degToRad(rngSigned(rng) * (weapon.spreadDeg ?? 0) * 0.5);
  const shot = buildShot(weapon, angle, {
    projectile: projectileFor(weapon, { explodeOnImpact: true }),
    explosion: {
      radius: weapon.blastRadius,
      damage: weapon.damage,
      edgeDamage: weapon.edgeDamage,
      knockback: weapon.knockback,
      selfDamageScale: weapon.selfDamageScale,
      falloff: 0.55,
      shake: 9,
      hitStopMs: 40,
    },
  });
  return {
    shots: [shot],
    consumedAmmo: 0,
    recoil: { x: -Math.cos(angle) * weapon.recoil, y: -Math.sin(angle) * weapon.recoil },
    shake: 3.4,
    hitStopMs: 26,
    jitterDeg: 5,
  };
}

/* ==================================================================== */
/*  7. heavyBody — piano, boulder                                        */
/* ==================================================================== */

function heavyBody(ctx) {
  const { weapon, aim } = ctx;
  if (!aim.canFire) return null;
  const elevation = degToRad(weapon.launchElevationDeg ?? 0);
  // Upward launch: negative Y. Facing decides the horizontal sign.
  const facing = Math.cos(aim.angle) >= 0 ? 1 : -1;
  const angle = facing >= 0 ? -elevation : Math.PI + elevation;
  return {
    shots: [],
    bodies: [{
      preset: weapon.preset,
      angle,
      speed: weapon.velocity,
      spin: (weapon.spin ?? 0.02) * facing,
      maxOnField: weapon.maxOnField ?? 2,
    }],
    consumedAmmo: 0,
    recoil: { x: -facing * weapon.recoil, y: -0.8 },
    shake: 3.6,
    hitStopMs: 30,
  };
}

/* ==================================================================== */
/*  8. bouncer — plasma                                                  */
/* ==================================================================== */

function bouncer(ctx) {
  const { weapon, aim, rng } = ctx;
  if (!aim.canFire) return null;
  const angle = aim.angle;
  return {
    shots: [buildShot(weapon, angle, {
      maxBounces: weapon.maxBounces,
      bounceDamageMult: weapon.bounceDamageMult,
      bounceDeviationDeg: weapon.bounceDeviationDeg,
      restitution: weapon.restitution,
      hitsOwnerAfterBounce: weapon.hitsOwnerAfterBounce,
      projectile: projectileFor(weapon, { lifeMs: weapon.lifeMs }),
      // A seeded deviation on the FIRST bounce so repeated shots differ.
      seed: Math.floor(rng() * 0xffff),
    })],
    consumedAmmo: 0,
    recoil: { x: -Math.cos(angle) * weapon.recoil, y: -Math.sin(angle) * weapon.recoil },
    shake: 0.9,
    hitStopMs: 3,
  };
}

/* ==================================================================== */
/*  9. cageShell — cage                                                  */
/* ==================================================================== */

function cageShell(ctx) {
  const { weapon, aim } = ctx;
  if (!aim.canFire) return null;
  return {
    shots: [buildShot(weapon, aim.angle, {
      // The shell is a lobbed, gravity-affected projectile that cages on impact.
      cageShell: true,
      projectile: projectileFor(weapon, { gravityScale: 1 }),
    })],
    consumedAmmo: 0,
    recoil: { x: -Math.cos(aim.angle) * weapon.recoil, y: -Math.sin(aim.angle) * weapon.recoil },
    shake: 1.2,
    hitStopMs: 8,
  };
}

/* ==================================================================== */
/* 10. selfPropel — jet arrow                                            */
/* ==================================================================== */

function selfPropel(ctx) {
  const { weapon, aim, fighter } = ctx;
  if (!aim.canFire) return null;
  const facing = Math.cos(aim.angle) >= 0 ? 1 : -1;
  const elevation = degToRad(weapon.launchElevationDeg ?? 0);
  const angle = facing >= 0 ? -elevation : Math.PI + elevation;
  return {
    shots: [],
    selfPropel: {
      speed: weapon.velocity,
      steps: weapon.steps,
      steerScale: weapon.steerScale,
      bounceBackSpeed: weapon.bounceBackSpeed,
      stumbleMs: weapon.bounceStumbleMs,
      damage: weapon.damage,
      knockback: weapon.knockback,
      structuralDamage: weapon.structuralDamage,
      angle,
      ownerId: fighter?.playerId ?? 0,
    },
    consumedAmmo: 0,
    recoil: { x: 0, y: 0 },
    shake: 1.0,
    hitStopMs: 0,
  };
}

export const WeaponBehaviors = {
  bullet,
  spray,
  chargeBeam,
  pushBeam,
  cone,
  rocket,
  heavyBody,
  bouncer,
  cageShell,
  selfPropel,

  /** Unknown behaviour never silently fires: withheld. */
  resolve(id) {
    return this[id] ?? null;
  },
};

export const BEHAVIOR_IDS = Object.freeze(Object.keys(WeaponBehaviors).filter((k) => typeof WeaponBehaviors[k] === 'function'));
