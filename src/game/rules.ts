import {
  ALL_WEAPON_IDS,
  BLOCK_SIZE,
  BlockMaterial,
  COLORS,
  DASH_ENERGY_COST,
  ENERGY_DELAY_BASE_MS,
  ENERGY_DELAY_COOLDOWN_RATIO,
  ENERGY_DELAY_MAX_MS,
  ENERGY_DELAY_MIN_MS,
  ENERGY_DRAIN_MARGIN,
  ENERGY_IDLE_MULTIPLIER,
  ENERGY_REGEN_MAX,
  ENERGY_REGEN_MIN,
  ENERGY_REGEN_PER_SEC,
  ENERGY_WEIGHT_RELIEF,
  GAME_HEIGHT,
  GAME_WIDTH,
  GROUND_HEIGHT,
  JUMP_HOLD_MAX_MS,
  MAX_ENERGY,
  MOVE,
  WeaponId,
} from './constants';

export interface ArenaBlockDef {
  col: number; // Supports fractional cols like 10.5 for exact centering
  rowFromBottom: number; // 0 = bottom-most grid row (center y = GAME_HEIGHT - BLOCK_SIZE/2)
  material: BlockMaterial;
  anchored?: boolean;
  bridgeGroup?: string;
  pillarGroup?: string;
}

export interface ArenaBlueprint {
  id: number;
  name: string;
  hasSnowWeather: boolean;
  hasGroundFloor: boolean;
  p1Spawn: { x: number; y: number };
  p2Spawn: { x: number; y: number };
  blocks: ArenaBlockDef[];
}

export function gridToWorld(col: number, rowFromBottom: number): { x: number; y: number } {
  return {
    x: col * BLOCK_SIZE + BLOCK_SIZE / 2,
    y: GAME_HEIGHT - GROUND_HEIGHT - rowFromBottom * BLOCK_SIZE - BLOCK_SIZE / 2,
  };
}

function lerpChannel(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

function lerpHexColor(c1: number, c2: number, t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  const r = lerpChannel((c1 >> 16) & 0xff, (c2 >> 16) & 0xff, clamped);
  const g = lerpChannel((c1 >> 8) & 0xff, (c2 >> 8) & 0xff, clamped);
  const b = lerpChannel(c1 & 0xff, c2 & 0xff, clamped);
  return (r << 16) | (g << 8) | b;
}

/**
 * Bright lime green (100%) -> olive-yellow (~60%) -> amber-orange (~35%) -> red (<20%) -> black (0%)
 */
export function getHealthBarColor(hpRatio: number): number {
  const r = Math.max(0, Math.min(1, hpRatio));
  if (r <= 0) return 0x000000;
  const lime = 0x5be338;
  const oliveYellow = 0xbec92d;
  const amberOrange = 0xe88a1e;
  const red = 0xe62b2b;

  if (r >= 0.6) {
    return lerpHexColor(oliveYellow, lime, (r - 0.6) / 0.4);
  }
  if (r >= 0.35) {
    return lerpHexColor(amberOrange, oliveYellow, (r - 0.35) / 0.25);
  }
  if (r >= 0.2) {
    return lerpHexColor(red, amberOrange, (r - 0.2) / 0.15);
  }
  return red;
}

export interface DashBarVisual {
  ratio: number;
  color: number;
  isReady: boolean;
  isOverdrive: boolean;
}

export function getEnergyBarState(
  energy: number,
  maxEnergy: number,
  dashCost: number,
  overdriveMsLeft: number,
  overdriveDurationMs: number
): DashBarVisual {
  if (overdriveMsLeft > 0) {
    const ratio = Math.max(0, Math.min(1, overdriveMsLeft / overdriveDurationMs));
    return {
      ratio,
      color: lerpHexColor(COLORS.DASH_OVERDRIVE_END, COLORS.DASH_OVERDRIVE_START, ratio),
      isReady: true,
      isOverdrive: true,
    };
  }
  const safeMax = Math.max(1, maxEnergy);
  const ratio = Math.max(0, Math.min(1, energy / safeMax));
  const isReady = energy >= dashCost;
  const color = !isReady
    ? COLORS.DASH_CHARGING
    : ratio >= 0.55
      ? COLORS.DASH_READY
      : COLORS.DASH_MID;
  return {
    ratio,
    color,
    isReady,
    isOverdrive: false,
  };
}

export function getDashBarState(
  dashChargeRatio: number,
  overdriveMsLeft: number,
  overdriveDurationMs: number
): DashBarVisual {
  return getEnergyBarState(
    dashChargeRatio * MAX_ENERGY,
    MAX_ENERGY,
    DASH_ENERGY_COST,
    overdriveMsLeft,
    overdriveDurationMs
  );
}

export interface EnergyProfile {
  /** Recovery rate while running (energy per second). */
  regenPerSec: number;
  /** Pause before that recovery starts, after spending. */
  regenDelayMs: number;
}

/**
 * Ammo/energy recharge derived from a weapon's own factors, so every weapon
 * gets a recovery curve that matches how it spends:
 *
 * - `discharge` = energyCost / cooldownMs: how fast the bar empties while held.
 * - `regen`     = discharge / drainMargin, so holding fire always out-spends
 *   recharge (energy stays meaningful) while short taps recover in a couple of
 *   seconds.
 * - margin shrinks as the weapon gets heavier, because slow heavy weapons
 *   spend most of the bar on dashes rather than shots.
 * - the pause before recovery scales with cooldown: spray weapons restart in
 *   ~90 ms, a Grand Piano takes ~260 ms.
 */
export function deriveEnergyProfile(spec: {
  energyCost: number;
  cooldownMs: number;
  weight: number;
}): EnergyProfile {
  const discharge = (spec.energyCost * 1000) / spec.cooldownMs;
  const margin = Math.max(
    1.05,
    ENERGY_DRAIN_MARGIN - ENERGY_WEIGHT_RELIEF * (spec.weight - 1)
  );
  const regenPerSec = Math.min(
    ENERGY_REGEN_MAX,
    Math.max(ENERGY_REGEN_MIN, discharge / margin)
  );
  const regenDelayMs = Math.min(
    ENERGY_DELAY_MAX_MS,
    Math.max(
      ENERGY_DELAY_MIN_MS,
      spec.cooldownMs * ENERGY_DELAY_COOLDOWN_RATIO + ENERGY_DELAY_BASE_MS
    )
  );
  return {
    regenPerSec: Math.round(regenPerSec * 10) / 10,
    regenDelayMs: Math.round(regenDelayMs),
  };
}

export function computeEnergyStep(params: {
  energy: number;
  maxEnergy?: number;
  regenDelayMs: number;
  dtMs: number;
  overdriveMs: number;
  isGrounded: boolean;
  isMoving: boolean;
  /** Weapon-specific recovery rate (defaults to the global fallback). */
  regenPerSec?: number;
  /** Standing still multiplies the rate by this (defaults to the global ratio). */
  idleMultiplier?: number;
}): { nextEnergy: number; nextRegenDelayMs: number } {
  const {
    energy,
    maxEnergy = MAX_ENERGY,
    regenDelayMs,
    dtMs,
    overdriveMs,
    isGrounded,
    isMoving,
    regenPerSec = ENERGY_REGEN_PER_SEC,
    idleMultiplier = ENERGY_IDLE_MULTIPLIER,
  } = params;

  if (overdriveMs > 0) {
    return { nextEnergy: maxEnergy, nextRegenDelayMs: 0 };
  }
  if (regenDelayMs > 0) {
    return { nextEnergy: energy, nextRegenDelayMs: Math.max(0, regenDelayMs - dtMs) };
  }
  const movingRate = regenPerSec;
  const idleRate = regenPerSec * idleMultiplier;
  const rate = isGrounded && !isMoving ? idleRate : movingRate;
  const nextEnergy = Math.min(maxEnergy, energy + rate * (dtMs / 1000));
  return { nextEnergy, nextRegenDelayMs: 0 };
}

export function computeJointStress(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  restLen: number,
  maxStretchPx: number
): { stretch: number; distSq: number; snapped: boolean } {
  const dx = bx - ax;
  const dy = by - ay;
  const distSq = dx * dx + dy * dy;
  const dist = Math.sqrt(distSq);
  const stretch = Math.abs(dist - restLen);
  return {
    stretch,
    distSq,
    snapped: stretch > maxStretchPx,
  };
}

export interface KeyboardAimState {
  angle: number;
  diagMemoryDir: -1 | 0 | 1;
  diagMemoryVert: -1 | 0 | 1;
  diagMemoryMs: number;
}

const DIAG_UP_OFFSET = (38 * Math.PI) / 180;
const DIAG_DOWN_OFFSET = (38 * Math.PI) / 180;

export function shortestAngleDiff(from: number, to: number): number {
  let diff = (to - from + Math.PI) % (Math.PI * 2);
  if (diff < 0) diff += Math.PI * 2;
  return diff - Math.PI;
}

export function stepAngleTowards(current: number, target: number, maxStepRad: number): number {
  const diff = shortestAngleDiff(current, target);
  if (Math.abs(diff) <= maxStepRad) return target;
  return current + Math.sign(diff) * maxStepRad;
}

/**
 * Pure-keyboard 8-way aiming:
 * - Forward (Left/Right): 0 or PI
 * - Up + Forward: -38 deg / -142 deg
 * - Up alone: -90 deg
 * - Down + Forward: +38 deg / +142 deg
 * - Down alone: +90 deg
 * Includes a 150ms diagonal-release latch so jump+shoot combos keep diagonal aim
 * even if Up/Down is released slightly before Shoot is pressed.
 */
export function resolveKeyboardAimTarget(params: {
  facing: 1 | -1;
  moveDir: -1 | 0 | 1;
  upHeld: boolean;
  downHeld: boolean;
  bodyAngleRad: number;
  diagMemoryVert: -1 | 0 | 1;
  diagMemoryMs: number;
}): number {
  const { facing, moveDir, upHeld, downHeld, bodyAngleRad, diagMemoryVert, diagMemoryMs } = params;
  const dir = moveDir !== 0 ? moveDir : facing;
  const vert: -1 | 0 | 1 = upHeld ? -1 : downHeld ? 1 : 0;

  if (vert === -1) {
    if (moveDir !== 0) {
      return dir === 1 ? -DIAG_UP_OFFSET : -Math.PI + DIAG_UP_OFFSET;
    }
    return -Math.PI / 2;
  }

  if (vert === 1) {
    if (moveDir !== 0) {
      return dir === 1 ? DIAG_DOWN_OFFSET : Math.PI - DIAG_DOWN_OFFSET;
    }
    return Math.PI / 2;
  }

  if (diagMemoryMs > 0 && diagMemoryVert !== 0) {
    if (diagMemoryVert === -1) {
      return dir === 1 ? -DIAG_UP_OFFSET : -Math.PI + DIAG_UP_OFFSET;
    }
    return dir === 1 ? DIAG_DOWN_OFFSET : Math.PI - DIAG_DOWN_OFFSET;
  }

  const tilt = Math.max(-0.26, Math.min(0.26, bodyAngleRad * 0.25));
  return dir === 1 ? tilt : Math.PI + tilt;
}

export function updateKeyboardAimState(
  prev: KeyboardAimState,
  params: {
    facing: 1 | -1;
    moveDir: -1 | 0 | 1;
    upHeld: boolean;
    downHeld: boolean;
    bodyAngleRad: number;
    dtMs: number;
  }
): KeyboardAimState {
  const { facing, moveDir, upHeld, downHeld, bodyAngleRad, dtMs } = params;
  const vert: -1 | 0 | 1 = upHeld ? -1 : downHeld ? 1 : 0;

  let diagMemoryDir = prev.diagMemoryDir;
  let diagMemoryVert = prev.diagMemoryVert;
  let diagMemoryMs = Math.max(0, prev.diagMemoryMs - dtMs);

  if (moveDir !== 0 && vert !== 0) {
    diagMemoryDir = moveDir;
    diagMemoryVert = vert;
    diagMemoryMs = 155;
  } else if (moveDir !== 0 && diagMemoryDir !== 0 && moveDir !== diagMemoryDir) {
    // Switching facing cancels prior diagonal latch immediately
    diagMemoryMs = 0;
    diagMemoryVert = 0;
  }

  const target = resolveKeyboardAimTarget({
    facing,
    moveDir,
    upHeld,
    downHeld,
    bodyAngleRad,
    diagMemoryVert,
    diagMemoryMs,
  });

  // Crisp fast barrel whip (~26 rad/s) so transitions feel alive yet instant
  const maxStep = 26 * (dtMs / 1000);
  const angle = stepAngleTowards(prev.angle, target, maxStep);

  return {
    angle,
    diagMemoryDir,
    diagMemoryVert,
    diagMemoryMs,
  };
}

export interface JumpStepResult {
  triggerInitialJump: boolean;
  triggerChargedJump: boolean;
  sustainBoost: boolean;
  cutEarly: boolean;
  nextHoldMs: number;
}

/**
 * Responsive jump state machine.
 *
 * A press always fires the jump on that very frame, even if the key is released
 * before the next simulation step (a one-frame tap used to be swallowed because
 * the old version required `upHeld`). Holding keeps the extra height; releasing
 * early cuts the remaining upward velocity for a variable short hop.
 */
export function computeJumpHoldStep(
  prevHoldMs: number,
  dtMs: number,
  isGrounded: boolean,
  upHeld: boolean,
  upJustPressed: boolean,
  isAscending: boolean
): JumpStepResult {
  const triggerInitialJump = upJustPressed && isGrounded;

  if (triggerInitialJump) {
    return {
      triggerInitialJump: true,
      triggerChargedJump: false,
      sustainBoost: false,
      cutEarly: false,
      nextHoldMs: 1,
    };
  }

  if (upHeld) {
    return {
      triggerInitialJump: false,
      triggerChargedJump: false,
      sustainBoost: false,
      cutEarly: false,
      nextHoldMs: prevHoldMs > 0 ? prevHoldMs + dtMs : 0,
    };
  }

  return {
    triggerInitialJump: false,
    triggerChargedJump: false,
    sustainBoost: false,
    cutEarly: prevHoldMs > 0 && prevHoldMs < JUMP_HOLD_MAX_MS && isAscending,
    nextHoldMs: 0,
  };
}

export type SurfaceKind = 'solid' | 'snow' | 'ice';

export interface MovementStepResult {
  nextVx: number;
  /** Extra downward acceleration in Matter velocity units/s² (0 when grounded). */
  extraGravity: number;
}

export interface WindState {
  currentVx: number;
  targetVx: number;
  timerMs: number;
}

export function computeWindStep(
  prev: WindState,
  dtMs: number,
  maxGust = 0.45,
  rng: () => number = Math.random
): WindState {
  let timerMs = prev.timerMs - dtMs;
  let targetVx = prev.targetVx;
  if (timerMs <= 0) {
    timerMs = 2400 + rng() * 2600;
    targetVx = (rng() * 2 - 1) * maxGust;
  }
  const alpha = Math.min(1, dtMs / 1400);
  const currentVx = prev.currentVx + (targetVx - prev.currentVx) * alpha;
  return { currentVx, targetVx, timerMs };
}

export interface MomentumTransferParams {
  m1: number;
  v1x: number;
  v1y: number;
  m2: number;
  v2x: number;
  v2y: number;
  normalX: number; // contact normal pointing from 1 toward 2
  normalY: number;
  restitution?: number; // default 0.32 partially elastic
  friction?: number; // default 0.12 tangential friction
}

export interface MomentumTransferResult {
  v1xNext: number;
  v1yNext: number;
  v2xNext: number;
  v2yNext: number;
  impulse: number;
  kineticEnergyTransferred: number;
}

/**
 * Physics Law 3 — Law of Conservation of Momentum (m1*v1 + m2*v2 = m1*v1' + m2*v2'):
 * In an isolated 2D contact between two bodies, momentum along both axes is strictly conserved.
 * Normal impulse J = (1 + e) * v_rel_normal / (1/m1 + 1/m2) transfers kinetic energy realistically
 * between fighters, dynamic crates, and boulders rather than abrupt stops, freezes, or phasing.
 */
export function computeNewtonianMomentumTransfer(
  params: MomentumTransferParams
): MomentumTransferResult {
  const {
    m1,
    v1x,
    v1y,
    m2,
    v2x,
    v2y,
    normalX,
    normalY,
    restitution = 0.32,
    friction = 0.12,
  } = params;

  const nLen = Math.hypot(normalX, normalY);
  if (nLen < 1e-6 || m1 <= 0 || m2 <= 0) {
    return {
      v1xNext: v1x,
      v1yNext: v1y,
      v2xNext: v2x,
      v2yNext: v2y,
      impulse: 0,
      kineticEnergyTransferred: 0,
    };
  }

  const nx = normalX / nLen;
  const ny = normalY / nLen;

  // Relative velocity of body 1 relative to body 2 along normal (1 -> 2)
  const relVx = v1x - v2x;
  const relVy = v1y - v2y;
  const vRelNormal = relVx * nx + relVy * ny;

  // Objects are separating or not closing along normal: no collision impulse
  if (vRelNormal <= 0) {
    return {
      v1xNext: v1x,
      v1yNext: v1y,
      v2xNext: v2x,
      v2yNext: v2y,
      impulse: 0,
      kineticEnergyTransferred: 0,
    };
  }

  const invM1 = 1 / m1;
  const invM2 = 1 / m2;
  const invMassSum = invM1 + invM2;

  // Normal impulse magnitude J = (1 + e) * vRelNormal / (1/m1 + 1/m2)
  const e = Math.max(0, Math.min(1, restitution));
  const jNormal = ((1 + e) * vRelNormal) / invMassSum;

  // Tangent vector
  const tx = -ny;
  const ty = nx;
  const vRelTangent = relVx * tx + relVy * ty;
  const maxFrictionImpulse = jNormal * friction;
  const jTangentRaw = vRelTangent / invMassSum;
  const jTangent = Math.max(-maxFrictionImpulse, Math.min(maxFrictionImpulse, jTangentRaw));

  // Total impulse vector on body 2: J = jNormal * n + jTangent * t
  const jx = jNormal * nx + jTangent * tx;
  const jy = jNormal * ny + jTangent * ty;

  // Exact conservation of linear momentum: delta(p1) = -J, delta(p2) = +J
  const v1xNext = v1x - jx * invM1;
  const v1yNext = v1y - jy * invM1;
  const v2xNext = v2x + jx * invM2;
  const v2yNext = v2y + jy * invM2;

  // Kinetic energy change on body 2
  const initialK2 = 0.5 * m2 * (v2x * v2x + v2y * v2y);
  const nextK2 = 0.5 * m2 * (v2xNext * v2xNext + v2yNext * v2yNext);
  const kineticEnergyTransferred = Math.max(0, nextK2 - initialK2);

  return {
    v1xNext,
    v1yNext,
    v2xNext,
    v2yNext,
    impulse: jNormal,
    kineticEnergyTransferred,
  };
}

export function computeCollisionImpact(
  relSpeed: number,
  attackerMass: number,
  defenderMass: number
): { damage: number; impulseScale: number } {
  const massRatio = Math.max(0.5, Math.min(2.4, attackerMass / Math.max(1, defenderMass)));
  const effectiveMomentum = relSpeed * Math.sqrt(massRatio);
  const damage = Math.min(24, Math.max(4, Math.round((effectiveMomentum - 4.2) * 2.5)));
  const impulseScale = 0.036 * massRatio;
  return { damage, impulseScale };
}

export interface EdgeEquilibriumResult {
  hasSupport: boolean;
  overhangPx: number;
  slipVx: number;
  tipAngleRad: number;
}

/**
 * Physics Law 1 — Center-of-Mass Static Equilibrium & Gravitational Toppling Torque (tau = m*g*d):
 * A rigid body remains balanced on a platform only while its vertical Center-of-Mass projection
 * sits within the support polygon [supportMinX, supportMaxX]. Once CoM overhangs an unsupported edge,
 * gravitational torque pulls and tilts it off the ledge instead of allowing impossible corner-hovering.
 */
export function computeEdgeEquilibrium(params: {
  playerX: number;
  supportMinX: number;
  supportMaxX: number;
  onSolidFloor: boolean;
}): EdgeEquilibriumResult {
  const { playerX, supportMinX, supportMaxX, onSolidFloor } = params;
  if (onSolidFloor) {
    return { hasSupport: true, overhangPx: 0, slipVx: 0, tipAngleRad: 0 };
  }

  // Tight 2.5px corner contact tolerance; beyond that the CoM has no vertical support underneath
  const leftEdge = supportMinX - 2.5;
  const rightEdge = supportMaxX + 2.5;

  if (playerX < leftEdge) {
    const overhangPx = leftEdge - playerX;
    return {
      hasSupport: false,
      overhangPx,
      slipVx: -Math.min(4.8, 1.45 + overhangPx * 0.16),
      tipAngleRad: -Math.min(0.28, 0.08 + overhangPx * 0.012),
    };
  }

  if (playerX > rightEdge) {
    const overhangPx = playerX - rightEdge;
    return {
      hasSupport: false,
      overhangPx,
      slipVx: Math.min(4.8, 1.45 + overhangPx * 0.16),
      tipAngleRad: Math.min(0.28, 0.08 + overhangPx * 0.012),
    };
  }

  // Subtle visual teeter lean when standing close (< 10px) to an exposed edge
  const distLeft = playerX - supportMinX;
  const distRight = supportMaxX - playerX;
  let tipAngleRad = 0;
  if (distLeft < 10 && distLeft < distRight) {
    tipAngleRad = -((10 - Math.max(0, distLeft)) / 10) * 0.09;
  } else if (distRight < 10 && distRight < distLeft) {
    tipAngleRad = ((10 - Math.max(0, distRight)) / 10) * 0.09;
  }

  return {
    hasSupport: true,
    overhangPx: 0,
    slipVx: 0,
    tipAngleRad,
  };
}

/**
 * Horizontal movement + airborne gravity model.
 *
 * Units: `vx`/`vy` are Matter body velocities (1 unit = 60 px/s). Accelerations
 * are units/s², integrated against the real fixed timestep. This keeps the
 * controller closed-loop stable: what we read back is exactly what we wrote,
 * so holding a direction can never feed velocity back into itself.
 *
 * - Ground: firm acceleration to a weight/surface-scaled top speed, crisp
 *   Coulomb friction stop, slope slip above the static friction angle.
 * - Air: reduced steering authority, momentum preserved, no friction gluing.
 * - External momentum (knockback/dash) throttles player authority so hits and
 *   dashes actually carry instead of being cancelled by held input.
 */
export function computeMovementStep(params: {
  moveDir: -1 | 0 | 1;
  downHeld: boolean;
  vx: number;
  vy: number;
  isGrounded: boolean;
  surface: SurfaceKind;
  moveFactor: number;
  hasExternalMomentum: boolean;
  weight?: number;
  airDragJitter?: number;
  windVx?: number;
  groundNormalY?: number;
  groundSlopeSign?: -1 | 0 | 1;
  dtMs?: number;
}): MovementStepResult {
  const {
    moveDir,
    downHeld,
    vx,
    vy,
    isGrounded,
    surface,
    moveFactor,
    hasExternalMomentum,
    weight = 1,
    airDragJitter = 0,
    windVx = 0,
    groundNormalY = -1,
    groundSlopeSign = 0,
    dtMs = 16.667,
  } = params;

  const dtSec = Math.max(0.004, Math.min(0.05, dtMs / 1000));
  const w = Math.max(0.75, weight);
  const weightSpeedMod = 1 / Math.pow(w, 0.22);
  const weightAccelMod = 1 / Math.pow(w, 0.35);
  const normalCos = isGrounded ? Math.max(0.72, Math.min(1, Math.abs(groundNormalY))) : 1;
  const sinTheta = isGrounded ? Math.sqrt(Math.max(0, 1 - normalCos * normalCos)) : 0;
  const muStatic = surface === 'ice' ? 0.06 : surface === 'snow' ? 0.55 : 0.95;
  const crouchFactor = isGrounded && downHeld ? 0.5 : 1;

  const speedCap =
    (isGrounded
      ? surface === 'ice'
        ? MOVE.iceSpeed
        : surface === 'snow'
          ? (MOVE.runSpeed + MOVE.iceSpeed) * 0.5
          : MOVE.runSpeed
      : MOVE.airSpeed) *
    moveFactor *
    weightSpeedMod *
    normalCos *
    crouchFactor;

  let nextVx = vx;
  const approach = (current: number, target: number, maxDelta: number) => {
    if (current < target) return Math.min(target, current + maxDelta);
    if (current > target) return Math.max(target, current - maxDelta);
    return current;
  };

  if (moveDir !== 0) {
    const targetVx = moveDir * speedCap;
    const reversing = Math.abs(vx) > 0.35 && Math.sign(vx) !== moveDir;

    const baseAccel = isGrounded
      ? surface === 'ice'
        ? MOVE.iceAccel
        : surface === 'snow'
          ? MOVE.snowAccel
          : MOVE.groundAccel
      : MOVE.airAccel;
    let accel = baseAccel * weightAccelMod * normalCos;
    if (reversing) accel *= MOVE.turnBoost;
    // Knocked-back / dashing fighters keep their momentum; input only nudges.
    if (hasExternalMomentum) accel *= isGrounded ? 0.4 : 0.28;

    const overspeed = Math.abs(vx) > speedCap && Math.sign(vx) === moveDir;
    if (overspeed && hasExternalMomentum) {
      // Preserve knockback/dash momentum while the player steers into it.
      nextVx = vx;
    } else if (overspeed) {
      // Never add speed in the direction we are already over-speeding; bleed
      // the excess back down towards the cap instead of locking it in.
      const bleed = (isGrounded ? MOVE.groundDecel * 0.6 : MOVE.airDecel * 0.8) * dtSec;
      const mag = Math.max(speedCap, Math.abs(vx) - bleed);
      nextVx = moveDir * mag;
    } else {
      nextVx = approach(vx, targetVx, accel * dtSec);
    }
  } else if (isGrounded && !hasExternalMomentum) {
    const tanTheta = sinTheta / normalCos;
    if (groundSlopeSign !== 0 && tanTheta > muStatic) {
      // Steep slope: gravity beats static friction, so the fighter slides.
      const slideAccel = (sinTheta - muStatic * normalCos) * 220;
      nextVx = Math.max(-MOVE.maxMomentum, Math.min(MOVE.maxMomentum, vx + groundSlopeSign * slideAccel * dtSec));
    } else {
      const decel =
        surface === 'ice' ? MOVE.iceDecel : surface === 'snow' ? MOVE.snowDecel : MOVE.groundDecel;
      nextVx = approach(vx, 0, decel * dtSec);
      if (Math.abs(nextVx) < 0.04) nextVx = 0;
    }
  } else if (!isGrounded) {
    // Airborne with no steering: preserve momentum, apply only slight drag and
    // a whisper of wind drift so knockback arcs stay readable.
    // Quadratic aerodynamic drag (F ∝ v²) so fast knockback arcs bleed off
    // faster than a gentle hop, while slow air control stays floaty-free.
    const drag = (0.02 * vx * vx + airDragJitter * 80) * dtSec;
    const relAir = vx - windVx * 0.35;
    const decayed = Math.sign(relAir) * Math.max(0, Math.abs(relAir) - drag);
    nextVx = decayed + windVx * 0.35;
    if (Math.abs(nextVx) < 0.03) nextVx = 0;
  } else if (isGrounded && hasExternalMomentum) {
    // Sliding to a stop after a hit while still on the floor.
    const slideFriction = (surface === 'ice' ? MOVE.iceDecel : 26) * dtSec;
    nextVx = approach(vx, 0, slideFriction);
  }

  nextVx = Math.max(-MOVE.maxMomentum, Math.min(MOVE.maxMomentum, nextVx));

  // Strict vertical independence: gravity is never coupled to horizontal input.
  let extraGravity = 0;
  if (!isGrounded) {
    if (downHeld && vy < MOVE.maxFallSpeed) {
      extraGravity = MOVE.fastFallBoost;
    } else if (vy > 0.8) {
      extraGravity = MOVE.fallGravityBoost;
    }
  }

  return { nextVx, extraGravity };
}

/**
 * Exact swept 2D segment vs AABB intersection test (returns t in [0, 1] or null).
 * Prevents high-speed projectiles from tunneling through fighters or blocks.
 */
export function segmentIntersectsAABB(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number
): number | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const minX = cx - halfW;
  const maxX = cx + halfW;
  const minY = cy - halfH;
  const maxY = cy + halfH;

  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-8) {
    if (x1 < minX || x1 > maxX) return null;
  } else {
    const invDx = 1 / dx;
    let t1 = (minX - x1) * invDx;
    let t2 = (maxX - x1) * invDx;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (Math.abs(dy) < 1e-8) {
    if (y1 < minY || y1 > maxY) return null;
  } else {
    const invDy = 1 / dy;
    let t1 = (minY - y1) * invDy;
    let t2 = (maxY - y1) * invDy;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  return tMin;
}

export function computeDamageAndKnockback(
  baseDamage: number,
  baseKnockback: number,
  hasShield: boolean
): { damage: number; knockback: number } {
  if (!hasShield) {
    return { damage: baseDamage, knockback: baseKnockback };
  }
  return {
    damage: Math.max(1, Math.round(baseDamage * 0.45)),
    knockback: baseKnockback * 0.4,
  };
}

export function checkRoundOutcome(
  p1Hp: number,
  p1Y: number,
  p2Hp: number,
  p2Y: number,
  deathY: number = GAME_HEIGHT + 52
): 'none' | 'p1' | 'p2' | 'draw' {
  const p1Dead = p1Hp <= 0 || p1Y > deathY;
  const p2Dead = p2Hp <= 0 || p2Y > deathY;
  if (p1Dead && p2Dead) return 'draw';
  if (p1Dead) return 'p2';
  if (p2Dead) return 'p1';
  return 'none';
}

export function pickRandomWeaponId(
  rng: () => number = Math.random,
  exclude?: WeaponId
): WeaponId {
  const pool = exclude ? ALL_WEAPON_IDS.filter((w) => w !== exclude) : ALL_WEAPON_IDS;
  const idx = Math.floor(rng() * pool.length) % pool.length;
  return pool[idx];
}

/**
 * Grounded arenas are the fairest place to fight (no accidental ring-outs), so
 * they are drawn more often than the abyss stages — but still at random, so a
 * session shuffles through the whole roster instead of repeating one layout.
 */
export const ARENA_GROUND_WEIGHT = 2.6;

export function pickRandomArenaIndex(
  lastIndex: number | null,
  rng: () => number = Math.random
): number {
  if (ARENAS.length <= 1) return 0;
  const weights = ARENAS.map((a) => (a.hasGroundFloor ? ARENA_GROUND_WEIGHT : 1));
  const total = weights.reduce((sum, w) => sum + w, 0);
  let roll = Math.min(total - 1e-6, Math.max(0, rng() * total));
  let idx = weights.length - 1;
  for (let i = 0; i < weights.length; i++) {
    if (roll < weights[i]) {
      idx = i;
      break;
    }
    roll -= weights[i];
  }
  if (lastIndex !== null && idx === lastIndex) {
    idx = (idx + 1 + Math.floor(rng() * (ARENAS.length - 1))) % ARENAS.length;
  }
  return idx;
}

/**
 * Extra per-step force that makes a body feel lighter than world gravity.
 *
 * Matter applies `mass * gravity.y * gravity.scale` to every dynamic body, so
 * subtracting `(1 - scale)` of it gives a projectile its own gravity
 * multiplier without touching global gravity (`scale = 0` → floats, `1` → full
 * weight).
 */
export function projectileGravityCompensation(
  mass: number,
  gravityY: number,
  gravityScale: number,
  gravityScaleUnit = 0.001
): number {
  const clamped = Math.max(0, Math.min(1, gravityScale));
  return -(1 - clamped) * mass * gravityY * gravityScaleUnit;
}

/**
 * Damage a block takes when something heavy lands on it.
 *
 * The load a structure can carry is finite: a falling slab crushes the board
 * under it in proportion to its momentum, so towers and bridges collapse under
 * their own weight once a support gives way. Stone shrugs most of it off.
 */
export function computeWeightSquash(params: {
  material: BlockMaterial;
  mass: number;
  impactSpeed: number;
  dropPx: number;
}): number {
  const { material, mass, impactSpeed, dropPx } = params;
  const toughness = material === 'stone' ? 2.4 : material === 'wood' ? 1 : material === 'snow' ? 1.35 : 1.5;
  // Matter masses are density * area, which runs ~10x a "sensible" slab weight;
  // dividing by 10 keeps ordinary settling chips small and a thrown piano lethal.
  const momentum = (mass / 10) * Math.max(0, impactSpeed) + dropPx * 0.02;
  return Math.max(0, Math.min(55, Math.round(momentum / toughness)));
}

function buildArena1(): ArenaBlueprint {
  const blocks: ArenaBlockDef[] = [];
  // Left & Right 2-wide tall wood edge columns (cols 0..1, 20..21)
  for (const col of [0, 1, 20, 21]) {
    for (let r = 0; r <= 5; r++) {
      blocks.push({
        col,
        rowFromBottom: r,
        material: 'wood',
        anchored: r === 0,
      });
    }
  }
  // Centered 14-wide x 3-high wood deck (cols 4..17)
  for (let col = 4; col <= 17; col++) {
    for (let r = 0; r <= 2; r++) {
      blocks.push({
        col,
        rowFromBottom: r,
        material: 'wood',
        anchored: r === 0,
      });
    }
  }
  return {
    id: 1,
    name: 'Flat Wood Deck',
    hasSnowWeather: false,
    hasGroundFloor: true,
    p1Spawn: gridToWorld(5.5, 3.6),
    p2Spawn: gridToWorld(15.5, 3.6),
    blocks,
  };
}

function buildArena2(): ArenaBlueprint {
  const blocks: ArenaBlockDef[] = [];
  // Symmetrical stepped ice-over-snow slopes descending to 2-block open pit at center (cols 10..11)
  const heights = [6, 6, 5, 5, 4, 4, 3, 3, 2, 2];
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i];
    for (const col of [i, 21 - i]) {
      for (let r = 0; r < h; r++) {
        const isTopIce = r >= h - 2;
        blocks.push({
          col,
          rowFromBottom: r,
          material: isTopIce ? 'ice' : 'snow',
          anchored: r === 0,
        });
      }
    }
  }
  return {
    id: 2,
    name: 'Ice V-Chasm',
    hasSnowWeather: true,
    hasGroundFloor: false,
    p1Spawn: gridToWorld(1.5, 6.6),
    p2Spawn: gridToWorld(19.5, 6.6),
    blocks,
  };
}

function buildArena3(): ArenaBlueprint {
  const blocks: ArenaBlockDef[] = [];
  // 22-wide x 3-high wood floor
  for (let col = 0; col < 22; col++) {
    for (let r = 0; r <= 2; r++) {
      blocks.push({
        col,
        rowFromBottom: r,
        material: 'wood',
        anchored: r === 0,
      });
    }
  }
  // Centered stepped pyramid: 11-wide base tapering to 1 peak block (11,9,7,5,3,1)
  const tiers = [11, 9, 7, 5, 3, 1];
  for (let t = 0; t < tiers.length; t++) {
    const count = tiers[t];
    const startCol = 10.5 - (count - 1) / 2;
    for (let i = 0; i < count; i++) {
      blocks.push({
        col: startCol + i,
        rowFromBottom: 3 + t,
        material: 'wood',
        anchored: false,
      });
    }
  }
  return {
    id: 3,
    name: 'Wood Pyramid',
    hasSnowWeather: false,
    hasGroundFloor: true,
    p1Spawn: gridToWorld(2.5, 3.6),
    p2Spawn: gridToWorld(18.5, 3.6),
    blocks,
  };
}

function buildArena4(): ArenaBlueprint {
  const blocks: ArenaBlockDef[] = [];
  // Centered 10-wide x 3-high floating ice/snow island (cols 6..15, rows 4..6)
  for (let col = 6; col <= 15; col++) {
    for (let r = 4; r <= 6; r++) {
      const material: BlockMaterial = r === 4 ? 'snow' : 'ice';
      const isCenterSupport = r === 4 && col >= 7 && col <= 14;
      blocks.push({
        col,
        rowFromBottom: r,
        material,
        anchored: isCenterSupport,
        bridgeGroup: r === 4 ? 'island_base' : undefined,
      });
    }
  }
  // Two narrow 1-wide outer ice towers over gaps (cols 2 and 19, rows 3..6)
  for (const col of [2, 19]) {
    for (let r = 3; r <= 6; r++) {
      blocks.push({
        col,
        rowFromBottom: r,
        material: r === 3 ? 'snow' : 'ice',
        anchored: r === 3,
      });
    }
  }
  return {
    id: 4,
    name: 'Floating Ice Island',
    hasSnowWeather: true,
    hasGroundFloor: false,
    p1Spawn: gridToWorld(7, 7.6),
    p2Spawn: gridToWorld(14, 7.6),
    blocks,
  };
}

function buildArena5(): ArenaBlueprint {
  const blocks: ArenaBlockDef[] = [];
  // Left/right 2-wide stone walls (0..1, 20..21) and inner 1-wide stone pillars (7, 14)
  const pillarSpecs = [
    { cols: [0, 1], group: 'pL' },
    { cols: [7], group: 'pML' },
    { cols: [14], group: 'pMR' },
    { cols: [20, 21], group: 'pR' },
  ];
  for (const p of pillarSpecs) {
    for (const col of p.cols) {
      for (let r = 0; r <= 6; r++) {
        blocks.push({
          col,
          rowFromBottom: r,
          material: 'stone',
          anchored: r === 0,
          pillarGroup: p.group,
        });
      }
    }
  }
  // Three horizontal spans (5, 6, 5 wide) of ice atop stone at r=5 (stone) & r=6 (ice)
  const spans = [
    { start: 2, end: 6, group: 'span_left' },
    { start: 8, end: 13, group: 'span_mid' },
    { start: 15, end: 19, group: 'span_right' },
  ];
  for (const span of spans) {
    for (let col = span.start; col <= span.end; col++) {
      blocks.push({
        col,
        rowFromBottom: 5,
        material: 'stone',
        bridgeGroup: span.group,
      });
      blocks.push({
        col,
        rowFromBottom: 6,
        material: 'ice',
      });
    }
  }
  return {
    id: 5,
    name: 'Ice/Stone Suspension Bridge',
    hasSnowWeather: true,
    hasGroundFloor: false,
    p1Spawn: gridToWorld(4, 7.6),
    p2Spawn: gridToWorld(17, 7.6),
    blocks,
  };
}

function buildArena6(): ArenaBlueprint {
  const blocks: ArenaBlockDef[] = [];
  // Seven evenly spaced 1-wide vertical stone columns rising from bottom abyss
  const cols = [1, 4, 7, 10.5, 14, 17, 20];
  for (let idx = 0; idx < cols.length; idx++) {
    const col = cols[idx];
    const height = idx === 3 ? 6 : idx % 2 === 0 ? 5 : 6;
    for (let r = 0; r < height; r++) {
      blocks.push({
        col,
        rowFromBottom: r,
        material: 'stone',
        anchored: r === 0,
        pillarGroup: `pillar_${idx}`,
      });
    }
  }
  return {
    id: 6,
    name: 'Seven Stone Pillars',
    hasSnowWeather: false,
    hasGroundFloor: false,
    p1Spawn: gridToWorld(4, 6.6),
    p2Spawn: gridToWorld(17, 6.6),
    blocks,
  };
}

function buildArena7(): ArenaBlueprint {
  const blocks: ArenaBlockDef[] = [];
  // 22-wide x 3-high wood deck
  for (let col = 0; col < 22; col++) {
    for (let r = 0; r <= 2; r++) {
      blocks.push({
        col,
        rowFromBottom: r,
        material: 'wood',
        anchored: r === 0,
      });
    }
  }
  // Centered 2-wide x 4-high vertical wooden wall (cols 10..11, r=3..6)
  for (const col of [10, 11]) {
    for (let r = 3; r <= 6; r++) {
      blocks.push({
        col,
        rowFromBottom: r,
        material: 'wood',
        anchored: false,
      });
    }
  }
  return {
    id: 7,
    name: 'Inverted-T Wood Wall',
    hasSnowWeather: false,
    hasGroundFloor: true,
    p1Spawn: gridToWorld(4, 3.6),
    p2Spawn: gridToWorld(17, 3.6),
    blocks,
  };
}

function buildArena8(): ArenaBlueprint {
  const blocks: ArenaBlockDef[] = [];
  // Four stone pillars matching #5 spacing (0..1, 7, 14, 20..21)
  const pillarSpecs = [
    { cols: [0, 1], group: 'pL' },
    { cols: [7], group: 'pML' },
    { cols: [14], group: 'pMR' },
    { cols: [20, 21], group: 'pR' },
  ];
  for (const p of pillarSpecs) {
    for (const col of p.cols) {
      for (let r = 0; r <= 7; r++) {
        blocks.push({
          col,
          rowFromBottom: r,
          material: 'stone',
          anchored: r === 0,
          pillarGroup: p.group,
        });
      }
    }
  }
  // Two parallel horizontal flexing wooden bridges (lower r=3, upper r=7)
  const spans = [
    { start: 2, end: 6, tag: 'l' },
    { start: 8, end: 13, tag: 'm' },
    { start: 15, end: 19, tag: 'r' },
  ];
  for (const row of [3, 7]) {
    for (const span of spans) {
      for (let col = span.start; col <= span.end; col++) {
        blocks.push({
          col,
          rowFromBottom: row,
          material: 'wood',
          bridgeGroup: `bridge_${row}_${span.tag}`,
        });
      }
    }
  }
  return {
    id: 8,
    name: 'Double-Tier Wood Bridges',
    hasSnowWeather: false,
    hasGroundFloor: false,
    p1Spawn: gridToWorld(4, 8.6),
    p2Spawn: gridToWorld(17, 8.6),
    blocks,
  };
}

function buildArena9(): ArenaBlueprint {
  const blocks: ArenaBlockDef[] = [];
  // Two isolated 4-wide tall wooden towers on opposite edges (0..3 and 18..21) separated by 14-wide abyss
  for (let col = 0; col <= 3; col++) {
    for (let r = 0; r <= 6; r++) {
      blocks.push({
        col,
        rowFromBottom: r,
        material: 'wood',
        anchored: r === 0,
      });
    }
  }
  for (let col = 18; col <= 21; col++) {
    for (let r = 0; r <= 6; r++) {
      blocks.push({
        col,
        rowFromBottom: r,
        material: 'wood',
        anchored: r === 0,
      });
    }
  }
  return {
    id: 9,
    name: 'Twin Wood Towers',
    hasSnowWeather: false,
    hasGroundFloor: false,
    p1Spawn: gridToWorld(1.5, 8.4),
    p2Spawn: gridToWorld(19.5, 8.4),
    blocks,
  };
}

function buildArena10(): ArenaBlueprint {
  const blocks: ArenaBlockDef[] = [];
  // Left/right 2-wide stone walls (0..1 and 20..21)
  for (const [cols, group] of [
    [[0, 1], 'pL'],
    [[20, 21], 'pR'],
  ] as [number[], string][]) {
    for (const col of cols) {
      for (let r = 0; r <= 7; r++) {
        blocks.push({
          col,
          rowFromBottom: r,
          material: 'stone',
          anchored: r === 0,
          pillarGroup: group,
        });
      }
    }
  }
  // Upper (r=7) and lower (r=3) horizontal wood decks spanning cols 2..19
  for (let col = 2; col <= 19; col++) {
    blocks.push({
      col,
      rowFromBottom: 3,
      material: 'wood',
      bridgeGroup: 'truss_lower',
    });
    blocks.push({
      col,
      rowFromBottom: 7,
      material: 'wood',
      bridgeGroup: 'truss_upper',
    });
  }
  // Spaced vertical wooden struts between lower and upper decks (r=4..6)
  for (const col of [5, 9, 12, 16]) {
    for (let r = 4; r <= 6; r++) {
      blocks.push({
        col,
        rowFromBottom: r,
        material: 'wood',
        bridgeGroup: `strut_${col}`,
      });
    }
  }
  return {
    id: 10,
    name: 'Truss Wood Bridge',
    hasSnowWeather: false,
    hasGroundFloor: false,
    p1Spawn: gridToWorld(4, 8.6),
    p2Spawn: gridToWorld(17, 8.6),
    blocks,
  };
}

export const ARENAS: ArenaBlueprint[] = [
  buildArena1(),
  buildArena2(),
  buildArena3(),
  buildArena4(),
  buildArena5(),
  buildArena6(),
  buildArena7(),
  buildArena8(),
  buildArena9(),
  buildArena10(),
];

export { GAME_WIDTH };
