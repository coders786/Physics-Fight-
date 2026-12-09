/**
 * WEAPON DEFINITIONS — all numeric tuning lives here.
 *
 * Chunk 1 ships handgun, smg and rocket_launcher. Chunks 2/4 append entries
 * (shotgun, railgun, grenade, flamethrower...) without touching WeaponManager,
 * because behaviors are resolved by `behavior` string through WeaponBehaviors.
 *
 * Fields:
 *   behavior       strategy key implemented in WeaponBehaviors.js
 *   damage         base damage per hit
 *   fireIntervalMs shot cadence
 *   projectileSpeed px/tick (60Hz)
 *   ammo           shots before reload; Infinity for unlimited
 *   reloadMs       reload duration (0 = no reload)
 *   spreadDeg      random cone
 *   pellets        projectiles per trigger pull
 *   knockback      {x,y} impulse applied to the target
 *   selfImpulse    recoil impulse applied to the shooter
 *   projectile     {radius, gravityScale, restitution, drag, lifeMs, texture}
 *   explosion      optional {radius, damage, knockback}
 *   aimJitterDeg   visible recoil (weapon sprite kick)
 */
export const WEAPONS = Object.freeze({
  handgun: {
    id: 'handgun',
    name: 'HANDGUN',
    short: 'HG',
    behavior: 'ballistic',
    tier: 'starter',
    damage: 12,
    fireIntervalMs: 165,
    projectileSpeed: 17.5,
    ammo: Infinity,
    reloadMs: 0,
    spreadDeg: 1.4,
    pellets: 1,
    knockback: { x: 3.2, y: -0.9 },
    selfImpulse: { x: -0.45, y: -0.1 },
    aimJitterDeg: 2.4,
    muzzleFlashScale: 1,
    shake: 0.6,
    hitStopMs: 26,
    projectile: {
      radius: 3.4,
      gravityScale: 0.02,
      restitution: 0.25,
      frictionAir: 0.004,
      drag: 0.02,
      lifeMs: 1600,
      texture: 'proj_bullet',
      bullet: true,
      speedClamp: 26,
      hitsOwnShooter: false,
    },
    tracer: { enabled: true, alpha: 0.32, width: 2 },
    color: 0xe8b64a,
  },

  smg: {
    id: 'smg',
    name: 'SMG',
    short: 'SMG',
    behavior: 'continuous',
    tier: 'starter',
    damage: 6.2,
    fireIntervalMs: 74,
    projectileSpeed: 16,
    ammo: 30,
    reloadMs: 1150,
    spreadDeg: 5.2,
    pellets: 1,
    knockback: { x: 1.5, y: -0.45 },
    selfImpulse: { x: -0.16, y: -0.03 },
    aimJitterDeg: 1.5,
    muzzleFlashScale: 0.8,
    shake: 0.32,
    hitStopMs: 12,
    projectile: {
      radius: 2.7,
      gravityScale: 0.05,
      restitution: 0.3,
      frictionAir: 0.006,
      drag: 0.02,
      lifeMs: 1350,
      texture: 'proj_bullet',
      bullet: true,
      speedClamp: 24,
      hitsOwnShooter: false,
    },
    tracer: { enabled: true, alpha: 0.2, width: 1.5 },
    color: 0xd9c27a,
  },

  rocket_launcher: {
    id: 'rocket_launcher',
    name: 'ROCKET LAUNCHER',
    short: 'RKT',
    behavior: 'heavy',
    tier: 'starter',
    damage: 34,
    fireIntervalMs: 1050,
    projectileSpeed: 9.2,
    ammo: 4,
    reloadMs: 0,
    spreadDeg: 0.6,
    pellets: 1,
    knockback: { x: 6.2, y: -2.4 },
    selfImpulse: { x: -1.4, y: -0.32 },
    aimJitterDeg: 5,
    muzzleFlashScale: 1.8,
    shake: 1.6,
    hitStopMs: 40,
    projectile: {
      radius: 7.5,
      gravityScale: 0.14,
      restitution: 0.15,
      frictionAir: 0.003,
      drag: 0.005,
      lifeMs: 3200,
      texture: 'proj_rocket',
      bullet: false,
      speedClamp: 20,
      hitsOwnShooter: false,
      explodeOnImpact: true,
    },
    explosion: {
      radius: 132,
      damage: 34,
      knockback: 12.5,
      selfDamageMult: 0.55,
      shake: 9,
      hitStopMs: 60,
      falloff: 0.55,
    },
    color: 0xc0503f,
  },
});

export const STARTER_WEAPON_IDS = Object.freeze(['handgun', 'smg', 'rocket_launcher']);

export const WEAPON_IDS = Object.freeze(Object.keys(WEAPONS));

/**
 * Balanced assignment: both players always receive the same weapon in a round
 * (mirror-fair), rotating through a shuffled bag so matches stay varied.
 */
export const WEAPON_ROTATION = Object.freeze(['handgun', 'smg', 'rocket_launcher']);

export function getWeapon(id) {
  return WEAPONS[id] || WEAPONS.handgun;
}
