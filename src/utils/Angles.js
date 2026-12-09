/** Angle helpers shared by Fighter aiming, Weapon sprites and projectiles. */

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

/**
 * Resolve an 8-way aim angle from facing, vertical intent and airborne state.
 * Rules (per spec):
 *   horizontal default
 *   up while holding jump/aim assist or airborne → -35°
 *   down (crouch key) → +40°
 * The returned vector is normalized so projectiles spawn cleanly.
 */
export function resolveAimAngle({ facing = 1, aimUp = false, aimDown = false, airborne = false }) {
  let deg = 0;
  if (aimDown) deg = 40;
  else if (aimUp || airborne) deg = -35;
  // Diagonal blending when both up+down are somehow held: favour down.
  const rad = deg * DEG;
  return facing >= 0 ? rad : Math.PI - rad;
}

export function angleToVector(angle) {
  return { x: Math.cos(angle), y: Math.sin(angle) };
}

/** Keep aim within playable bounds so nobody fires into the floor at 89°. */
export function clampAimAngle(angle) {
  let a = angle;
  const min = -35 * DEG;
  const max = 40 * DEG;
  // Normalize into right-facing representation.
  const facing = Math.cos(a) >= 0 ? 1 : -1;
  if (facing >= 0) {
    a = Math.min(Math.max(a, min), max);
  } else {
    const mirrored = Math.PI - a;
    const clamped = Math.min(Math.max(mirrored, min), max);
    a = Math.PI - clamped;
  }
  return a;
}
