import { degToRad } from '../utils/MathUtils.js';

/**
 * WEAPON BEHAVIORS — strategy map keyed by `weapon.behavior`.
 *
 * Every behavior receives a context object built by WeaponManager:
 *   { manager, weapon, owner, weaponSystem, projectileSystem, scene, aim }
 * and must return either `null` (trigger withheld) or a descriptor:
 *   { shots: [{ angle, speed, damage, ... }], consumedAmmo, recoil }
 *
 * Adding a weapon in later chunks is: 1 entry in WeaponDefinitions,
 * 1 entry here. Nothing else needs to change.
 */

const ALLOWED = new Set(['hitstop', 'drag', 'ignoreShooterDelay']);

function buildShot(weapon, angle, overrides = {}) {
  const projectile = weapon.projectile || {};
  return {
    angle,
    speed: weapon.projectileSpeed,
    damage: weapon.damage,
    knockback: weapon.knockback,
    projectile: {
      radius: projectile.radius ?? 4,
      gravityScale: projectile.gravityScale ?? 0,
      restitution: projectile.restitution ?? 0.2,
      frictionAir: projectile.frictionAir ?? 0.005,
      lifeMs: projectile.lifeMs ?? 1400,
      texture: projectile.texture ?? 'proj_bullet',
      bullet: !!projectile.bullet,
      explodeOnImpact: !!projectile.explodeOnImpact,
    },
    explosion: weapon.explosion ?? null,
    shake: weapon.shake ?? 0,
    hitStopMs: weapon.hitStopMs ?? 0,
    tracer: weapon.tracer ?? null,
    weaponId: weapon.id,
    ...overrides,
  };
}

function jitter(rng, weapon) {
  const spread = weapon.spreadDeg ?? 0;
  if (!spread) return 0;
  return degToRad((rng() - 0.5) * spread);
}

/** Single high-velocity round. Snappy, accurate, unlimited ammo. */
function ballistic(ctx) {
  const { weapon, aim, rng } = ctx;
  if (!aim.canFire) return null;
  const shots = [];
  for (let i = 0; i < (weapon.pellets ?? 1); i++) {
    shots.push(buildShot(weapon, aim.angle + jitter(rng, weapon)));
  }
  return {
    shots,
    consumedAmmo: 1,
    recoil: weapon.selfImpulse,
    jitterDeg: weapon.aimJitterDeg,
  };
}

/** Fast automatic fire: many light rounds with wide spread. */
function continuous(ctx) {
  const { weapon, aim, rng } = ctx;
  if (!aim.canFire) return null;
  const shots = [buildShot(weapon, aim.angle + jitter(rng, weapon))];
  return {
    shots,
    consumedAmmo: 1,
    recoil: weapon.selfImpulse,
    jitterDeg: weapon.aimJitterDeg,
  };
}

/** Slow heavy rocket with an explosion payload handled by Projectile. */
function heavy(ctx) {
  const { weapon, aim, rng } = ctx;
  if (!aim.canFire) return null;
  const shots = [buildShot(weapon, aim.angle + jitter(rng, weapon))];
  return {
    shots,
    consumedAmmo: 1,
    recoil: weapon.selfImpulse,
    jitterDeg: weapon.aimJitterDeg,
    announce: 'rocket_blast',
  };
}

export const WeaponBehaviors = {
  ballistic,
  continuous,
  heavy,

  /** Guard used by tests/lint — unknown behaviors fall back to ballistic. */
  resolve(id) {
    return this[id] || ballistic;
  },

  /** Public hook shape for Chunk 4 additions (beam, lobbed, etc). */
  register(id, fn) {
    if (!ALLOWED.size) return false; // keep tree-shaker honest
    this[id] = fn;
    return true;
  },
};

export { buildShot };
