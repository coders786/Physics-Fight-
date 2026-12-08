export const BLOCK_SIZE = 58;
export const GRID_COLS = 22;
export const GAME_WIDTH = GRID_COLS * BLOCK_SIZE; // 1276
export const GAME_HEIGHT = 720;
export const GROUND_HEIGHT = 34;
export const PHYSICS_HZ = 90;
export const FIXED_STEP_MS = 1000 / PHYSICS_HZ;
export const STEP_VEL_SCALE = 60 / PHYSICS_HZ;

export const PLAYER_SIZE = 52;
export const PLAYER_MAX_HP = 120;

/*
 * Matter.js normalizes every body velocity to its 60 Hz base delta, i.e. one
 * velocity unit is 60 px/s no matter which fixed step (90 Hz here) is used.
 * Movement code reads velocity directly in these units and only multiplies by
 * STEP_VEL_SCALE when converting a desired velocity into one 90 Hz displacement.
 */

/**
 * Ground/air movement tuning, expressed in Matter velocity units per second.
 * 1 unit/s == 60 px/s². Keeping the numbers in one place makes the feel
 * auditable instead of burying magic factors in the controller.
 */
export const MOVE = {
  runSpeed: 4.3, // 258 px/s
  iceSpeed: 5.5,
  airSpeed: 4.1,
  groundAccel: 34, // u/s² → 2040 px/s²
  airAccel: 17,
  turnBoost: 1.9,
  groundDecel: 52,
  airDecel: 6,
  iceAccel: 7,
  iceDecel: 2.2,
  snowAccel: 20,
  snowDecel: 30,
  maxMomentum: 19,
  jumpSpeed: 14.4, // 864 px/s → ~196 px apex at gravity 1.9 (clears a 3-block deck)
  jumpCutFactor: 0.42,
  fallGravityBoost: 9, // extra u/s² while descending
  fastFallBoost: 26,
  maxFallSpeed: 17.5,
  coyoteMs: 110,
  jumpBufferMs: 140,
  wallSlideMaxFall: 3.4,
  wallJumpPush: 6.6,
  wallJumpLift: 11.0,
  wallDetectPx: 10,
  dashSpeed: 15.5,
  dashMs: 170,
};
export const JUMP_HOLD_MAX_MS = 300;
export const MAX_ENERGY = 100;
export const ENERGY_REGEN_PER_SEC = 28;
export const ENERGY_REGEN_IDLE_PER_SEC = 34;
export const ENERGY_REGEN_DELAY_MS = 160;
export const DASH_ENERGY_COST = 28;
export const DASH_COOLDOWN_MS = 240;
export const DASH_RECHARGE_MS = 1750;
export const OVERDRIVE_DURATION_MS = 5500;
export const SHIELD_DURATION_MS = 5500;
export const BURN_DURATION_MS = 2600;
export const CAGE_DURATION_MS = 2400;

export const COLORS = {
  SKY: 0x3b9a93,
  SKY_HEX: '#3B9A93',
  SKYLINE: 0x338d86,
  FUNNEL: 0x215754,
  GROUND_FILL: 0x1b1e22,
  GROUND_TOP: 0x59b52a,
  GROUND_SEAM: 0x111316,
  BEDROCK_BASE: 0x1b1e22,
  BEDROCK_DARK: 0x111316,
  BEDROCK_LIGHT: 0x2d3238,
  DIRT_BASE: 0x866043,
  DIRT_DARK: 0x5a3f2b,
  DIRT_LIGHT: 0x9f7453,
  GRASS_TOP: 0x59b52a,
  GRASS_SHADOW: 0x3d821a,
  GRASS_HIGHLIGHT: 0x7be03f,
  PANEL: 0x4b6b6a,
  BLACK: 0x000000,
  WHITE: 0xffffff,

  P1_PRIMARY: 0x6b6be8,
  P1_LIGHT: 0x8d8df2,
  P1_SCORE_HEX: '#9E9EF5',
  P1_KEYCAP: 0x3b3b75,

  P2_PRIMARY: 0xee6b5b,
  P2_LIGHT: 0xf48d80,
  P2_SCORE_HEX: '#F49D92',
  P2_KEYCAP: 0x7a3931,

  SHIELD_CYAN: 0x3df5ff,
  ENERGY_YELLOW: 0xffe633,
  BURN_ORANGE: 0xff7b1c,

  DASH_CHARGING: 0x1e56c9,
  DASH_MID: 0x2596f0,
  DASH_READY: 0x22e3ff,
  DASH_OVERDRIVE_START: 0xffe838,
  DASH_OVERDRIVE_END: 0xff7b1c,

  WOOD_BASE: 0xc98f53,
  WOOD_LIGHT: 0xdca76c,
  WOOD_DARK: 0x996432,

  ICE_BASE: 0x95dcf7,
  ICE_LIGHT: 0xc9f0ff,
  ICE_DARK: 0x67b6d8,

  SNOW_BASE: 0xedf6fa,
  SNOW_LIGHT: 0xffffff,
  SNOW_DARK: 0xc7dce6,

  STONE_BASE: 0x8f989e,
  STONE_LIGHT: 0xb1b9be,
  STONE_DARK: 0x677076,
  STONE_DAMAGED_BASE: 0x3f4448,
  STONE_DAMAGED_LIGHT: 0x555b60,
  STONE_DAMAGED_DARK: 0x272a2d,
} as const;

export type WeaponId =
  | 'cage'
  | 'boulder'
  | 'plasma'
  | 'jet'
  | 'sniper'
  | 'smg'
  | 'flamethrower'
  | 'piano'
  | 'handgun'
  | 'laser'
  | 'rocket'
  | 'staff';

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  cooldownMs: number;
  damage: number;
  knockback: number;
  recoil: number;
  weight: number; // Fighter effective mass multiplier (0.93 agile .. 1.14 heavy)
  energyCost: number; // Energy consumed from shared energy/ammo bar per fire
}

export const WEAPON_SPECS: Record<WeaponId, WeaponSpec> = {
  cage: {
    id: 'cage',
    name: 'Cage Launcher',
    cooldownMs: 650,
    damage: 18,
    knockback: 0.052,
    recoil: 0.022,
    weight: 1.02,
    energyCost: 20,
  },
  boulder: {
    id: 'boulder',
    name: 'Boulder Cannon',
    cooldownMs: 860,
    damage: 30,
    knockback: 0.086,
    recoil: 0.044,
    weight: 1.08,
    energyCost: 26,
  },
  plasma: {
    id: 'plasma',
    name: 'Bouncy Plasma',
    cooldownMs: 490,
    damage: 17,
    knockback: 0.052,
    recoil: 0.018,
    weight: 0.96,
    energyCost: 14,
  },
  jet: {
    id: 'jet',
    name: 'Jet Arrow',
    cooldownMs: 680,
    damage: 27,
    knockback: 0.098,
    recoil: 0,
    weight: 0.93,
    energyCost: 26,
  },
  sniper: {
    id: 'sniper',
    name: 'Sniper Rifle',
    cooldownMs: 960,
    damage: 36,
    knockback: 0.08,
    recoil: 0.058,
    weight: 1.06,
    energyCost: 32,
  },
  smg: {
    id: 'smg',
    name: 'SMG',
    cooldownMs: 140,
    damage: 5,
    knockback: 0.012,
    recoil: 0.007,
    weight: 0.95,
    energyCost: 5,
  },
  flamethrower: {
    id: 'flamethrower',
    name: 'Flamethrower',
    cooldownMs: 90,
    damage: 3,
    knockback: 0.006,
    recoil: 0.01,
    weight: 1.02,
    energyCost: 3.5,
  },
  piano: {
    id: 'piano',
    name: 'Grand Piano Launcher',
    cooldownMs: 1120,
    damage: 42,
    knockback: 0.112,
    recoil: 0.08,
    weight: 1.14,
    energyCost: 42,
  },
  handgun: {
    id: 'handgun',
    name: 'Handgun',
    cooldownMs: 450,
    damage: 17,
    knockback: 0.046,
    recoil: 0.02,
    weight: 0.94,
    energyCost: 12,
  },
  laser: {
    id: 'laser',
    name: 'Laser Cannon',
    cooldownMs: 1000,
    damage: 37,
    knockback: 0.092,
    recoil: 0.065,
    weight: 1.06,
    energyCost: 35,
  },
  rocket: {
    id: 'rocket',
    name: 'Rocket Launcher',
    cooldownMs: 1020,
    damage: 38,
    knockback: 0.108,
    recoil: 0.048,
    weight: 1.1,
    energyCost: 38,
  },
  staff: {
    id: 'staff',
    name: 'Crystal Staff',
    cooldownMs: 980,
    damage: 36,
    knockback: 0.09,
    recoil: 0.068,
    weight: 1.0,
    energyCost: 34,
  },
};

export const ALL_WEAPON_IDS: WeaponId[] = Object.keys(WEAPON_SPECS) as WeaponId[];

export type PickupType = 'shield' | 'energy' | 'medkit';

export type BlockMaterial = 'wood' | 'ice' | 'snow' | 'stone';
