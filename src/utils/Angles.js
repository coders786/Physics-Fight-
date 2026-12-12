/**
 * Angle helpers shared by Fighter aiming, Weapon sprites, beams and
 * projectiles (spec 3.3).
 */

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

import { AIM_CONFIG } from '../config/combatConfig.js';

/** Wrap an angle into (-PI, PI]. */
export function wrapAngle(a) {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x <= -Math.PI) x += Math.PI * 2;
  return x;
}

/** Angle for a facing direction, in the right-facing representation (0..PI/2 mirrored). */
export function facingAngle(facing, deg) {
  const rad = deg * DEG;
  return facing >= 0 ? rad : Math.PI - rad;
}

/**
 * Resolve the aim angle from keyboard state (spec 3.3).
 *
 *   grounded + aim down          -> +40 degrees (into the floor ahead)
 *   airborne + aim down, no move -> straight down (90)
 *   airborne + aim down + move   -> 40 degree diagonal
 *   otherwise                    -> horizontal along facing
 *
 * Aim UP is intentionally absent: the only upward aim in the game comes from
 * launch elevation (pianos, boulders) and from the aim assist, which keeps
 * ground combat readable.
 */
export function resolveAimAngle({
  facing = 1,
  aimDown = false,
  airborne = false,
  moveX = 0,
  crouching = false,
} = {}) {
  if (!aimDown && !crouching) return facing >= 0 ? 0 : Math.PI;
  if (!airborne) {
    return facingAngle(facing, AIM_CONFIG.GROUND_AIM_DOWN_DEG);
  }
  // In the air: straight down only when the player is not steering.
  if (moveX === 0) {
    return facingAngle(1, AIM_CONFIG.AIR_AIM_STRAIGHT_DOWN_DEG);
  }
  return facingAngle(facing, AIM_CONFIG.GROUND_AIM_DOWN_DEG);
}

export function angleToVector(angle) {
  return { x: Math.cos(angle), y: Math.sin(angle) };
}

/**
 * Soft aim assist (spec 3.3).
 *
 * Only straight-line weapons qualify, and the correction only ever moves the
 * aim VERTICALLY toward the opponent: it never tracks horizontally, so it
 * cannot be used as an aimbot and it cannot fight the player's own facing.
 *
 * The opponent's offset from the muzzle is measured; if its vertical component
 * is within `AIM_ASSIST_VERTICAL_WINDOW_DEG` of the current aim line, the aim
 * is nudged by at most `AIM_ASSIST_MAX_CORRECTION_DEG` (scaled by how close the
 * offset is to the line).
 *
 * @returns {number} the corrected angle, unchanged when no assist applies
 */
export function applyAimAssist({
  angle = 0,
  muzzle = { x: 0, y: 0 },
  target = null,
  enabled = true,
  facing = 1,
} = {}) {
  if (!enabled || !AIM_CONFIG.AIM_ASSIST_ENABLED || !target) return angle;
  const dx = (target.x ?? 0) - muzzle.x;
  const dy = (target.y ?? 0) - muzzle.y;
  if (dx * facing <= 0) return angle; // target is behind: never turn around
  const line = Math.atan2(dy, dx);
  const delta = wrapAngle(line - angle);
  const deltaDeg = Math.abs(delta * RAD);
  const window = AIM_CONFIG.AIM_ASSIST_VERTICAL_WINDOW_DEG;
  if (deltaDeg > window) return angle;
  const maxRad = AIM_CONFIG.AIM_ASSIST_MAX_CORRECTION_DEG * DEG;
  // Ease the correction: exact alignment needs none, edge of the window gets
  // none either, the middle gets the full nudge.
  const t = 1 - deltaDeg / window;
  const correction = Math.sign(delta) * Math.min(Math.abs(delta), maxRad) * Math.max(0, t);
  return wrapAngle(angle + correction);
}

/** Keep aim within playable bounds so nobody fires into the floor at 89 degrees. */
export function clampAimAngle(angle) {
  let a = angle;
  const min = -80 * DEG;
  const max = 40 * DEG;
  const facing = Math.cos(a) >= 0 ? 1 : -1;
  if (facing >= 0) {
    a = Math.min(Math.max(a, min), max);
  } else {
    const mirrored = Math.PI - a;
    const clamped = Math.min(Math.max(mirrored, 0), 80 * DEG);
    a = Math.PI - clamped;
  }
  return a;
}
