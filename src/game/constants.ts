export const BLOCK_SIZE = 58;
export const GRID_COLS = 22;
export const GAME_WIDTH = GRID_COLS * BLOCK_SIZE; // 1276
export const GAME_HEIGHT = 720;
export const GROUND_HEIGHT = 34;
export const PHYSICS_HZ = 90;
/** World gravity (Matter units). Mirrored into the Phaser config in main.ts. */
export const GRAVITY_Y = 1.9;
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
  maxMomentum: 22,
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
  // A dash is a committed launch: ~250 ms at 19.5 u/s carries a cube ~285 px,
  // and the momentum is preserved so a dash-jump crosses most of an arena.
  dashSpeed: 19.5,
  dashMs: 250,
  /** Diagonal dashes convert this much of the dash into lift. */
  dashLiftTrade: 0.92,
  /** Jump strength multiplier while a dash is still active (dash-jump). */
  dashJumpBoost: 1.24,
};
export const JUMP_HOLD_MAX_MS = 300;
export const MAX_ENERGY = 100;
/** Fallback recovery used when no weapon profile is supplied. */
export const ENERGY_REGEN_PER_SEC = 28;
export const ENERGY_REGEN_IDLE_PER_SEC = 34;
export const ENERGY_REGEN_DELAY_MS = 160;
export const DASH_ENERGY_COST = 28;

// --- Per-weapon ammo recharge model -----------------------------------------
// Recharge is derived from each weapon's own factors instead of one flat rate:
//   discharge (energy/sec while held) = energyCost / cooldownMs
//   recharge  (energy/sec)            = discharge / drainMargin
// A margin above 1 guarantees holding fire always empties the bar, and the
// margin shrinks as the weapon gets heavier (slow weapons spend most of their
// bar on dashes, not on shots).
export const ENERGY_DRAIN_MARGIN = 1.38;
export const ENERGY_WEIGHT_RELIEF = 0.35;
export const ENERGY_REGEN_MIN = 20;
export const ENERGY_REGEN_MAX = 34;
/** Standing still recharges this much faster than running. */
export const ENERGY_IDLE_MULTIPLIER = ENERGY_REGEN_IDLE_PER_SEC / ENERGY_REGEN_PER_SEC;
/** Recovery starts later for slow, heavy weapons than for fast ones. */
export const ENERGY_DELAY_COOLDOWN_RATIO = 0.2;
export const ENERGY_DELAY_BASE_MS = 40;
export const ENERGY_DELAY_MIN_MS = 90;
export const ENERGY_DELAY_MAX_MS = 280;
/** Dashes always pause recharge for at least this long. */
export const DASH_REGEN_DELAY_MS = 150;
export const DASH_COOLDOWN_MS = 240;
export const DASH_RECHARGE_MS = 1750;
export const OVERDRIVE_DURATION_MS = 5500;
export const SHIELD_DURATION_MS = 5500;
export const BURN_DURATION_MS = 2600;
export const CAGE_DURATION_MS = 2400;

export const COLORS = {
  // 32-bit arcade dusk: near-black zenith, violet sky, burning horizon.
  SKY: 0x1b1440,
  SKY_HEX: '#0B0A1E',
  SKY_TOP: 0x05060f,
  SKY_MID: 0x1b1440,
  SKY_WARM: 0x6a2a5e,
  SKY_HORIZON: 0xf2803c,
  SUN_CORE: 0xffd76a,
  SUN_MID: 0xff9a4a,
  SUN_GLOW: 0xffb35c,
  CITY_FAR: 0x2a2350,
  CITY_NEAR: 0x0d0a1e,
  WINDOW: 0xffc95c,
  WINDOW_BRIGHT: 0xfff0b0,
  SKYLINE: 0x0d0a1e,
  FUNNEL: 0x1a1330,
  GROUND_FILL: 0x140f1c,
  GROUND_TOP: 0x4ec24f,
  GROUND_SEAM: 0x111316,
  BEDROCK_BASE: 0x241a2e,
  BEDROCK_DARK: 0x14101c,
  BEDROCK_LIGHT: 0x3a2c48,
  DIRT_BASE: 0x8a4f2a,
  DIRT_DARK: 0x5c3018,
  DIRT_LIGHT: 0xb36a3a,
  GRASS_TOP: 0x4ec24f,
  GRASS_SHADOW: 0x2b7a35,
  GRASS_HIGHLIGHT: 0x9bf06a,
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

/**
 * Every weapon has its own firing archetype so no two share a mechanic:
 * burst (handgun), spray bloom (smg), rail pierce (sniper), cone burn
 * (flamethrower), ricochet (plasma), ground roller (boulder), overhead drop
 * (piano), trap (cage), thrust dash (jet), splash + kick (rocket), piercing
 * beam (laser), homing crystal (staff).
 */
export type WeaponArchetype =
  | 'burst'
  | 'spray'
  | 'rail'
  | 'flame'
  | 'ricochet'
  | 'roller'
  | 'drop'
  | 'trap'
  | 'thrust'
  | 'rocket'
  | 'beam'
  | 'homing';

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  /** Firing mechanic; the scene switches on this, not on the weapon id. */
  archetype: WeaponArchetype;
  /** Short gameplay-flavour line surfaced in the HUD. */
  tagline: string;
  /** Hold-to-fire. */
  auto?: boolean;
  cooldownMs: number;
  damage: number;
  knockback: number;
  recoil: number;
  weight: number; // Fighter effective mass multiplier (0.93 agile .. 1.14 heavy)
  energyCost: number; // Energy consumed from shared energy/ammo bar per fire
}

export const WEAPON_SPECS: Record<WeaponId, WeaponSpec> = {
  // Burst: three pinpoint rounds per trigger pull.
  handgun: {
    id: 'handgun',
    name: 'Duelist Sidearm',
    archetype: 'burst',
    tagline: 'BURST x3',
    cooldownMs: 620,
    damage: 24, // 3 rounds x 8
    knockback: 0.05,
    recoil: 0.02,
    weight: 0.94,
    energyCost: 20,
  },
  // Spray: cheapest bullets, accuracy blooms while the trigger is held.
  smg: {
    id: 'smg',
    name: 'Rattle SMG',
    archetype: 'spray',
    tagline: 'SPRAY - BLOOM',
    auto: true,
    cooldownMs: 140,
    damage: 5,
    knockback: 0.012,
    recoil: 0.007,
    weight: 0.95,
    energyCost: 5,
  },
  // Rail: hypervelocity slug that punches through cover and one fighter.
  sniper: {
    id: 'sniper',
    name: 'Rail Sniper',
    archetype: 'rail',
    tagline: 'PIERCES COVER',
    cooldownMs: 960,
    damage: 36,
    knockback: 0.08,
    recoil: 0.058,
    weight: 1.06,
    energyCost: 36,
  },
  // Flame: only burn source in the game - chip damage plus a damage-over-time.
  flamethrower: {
    id: 'flamethrower',
    name: 'Burner',
    archetype: 'flame',
    tagline: 'SETS ALIGHT',
    auto: true,
    cooldownMs: 90,
    damage: 2.6,
    knockback: 0.014,
    recoil: 0.01,
    weight: 1.02,
    energyCost: 3.4,
  },
  // Ricochet: pinballs off the level, gaining speed with every bounce.
  plasma: {
    id: 'plasma',
    name: 'Bouncy Plasma',
    archetype: 'ricochet',
    tagline: 'RICOCHET',
    cooldownMs: 490,
    damage: 17,
    knockback: 0.052,
    recoil: 0.018,
    weight: 0.96,
    energyCost: 16,
  },
  // Roller: heavy rock that rolls along the floor crushing whatever it touches.
  boulder: {
    id: 'boulder',
    name: 'Boulder Cannon',
    archetype: 'roller',
    tagline: 'ROLLS - CRUSHES',
    cooldownMs: 860,
    damage: 30,
    knockback: 0.086,
    recoil: 0.044,
    weight: 1.08,
    energyCost: 34,
  },
  // Throw: the piano is hurled along the aim line, tumbles under real gravity
  // and crushes whatever it lands on. Aiming down still drops it on your head.
  piano: {
    id: 'piano',
    name: 'Grand Piano',
    archetype: 'drop',
    tagline: 'HURL - CRUSHES',
    cooldownMs: 1120,
    damage: 42,
    knockback: 0.112,
    recoil: 0.02,
    weight: 1.2,
    energyCost: 45,
  },
  // Trap: lobs a cage that locks the target in place.
  cage: {
    id: 'cage',
    name: 'Cage Launcher',
    archetype: 'trap',
    tagline: 'TRAPS TARGET',
    cooldownMs: 650,
    damage: 18,
    knockback: 0.03,
    recoil: 0.022,
    weight: 1.02,
    energyCost: 22,
  },
  // Thrust: no projectile - the fighter becomes the weapon.
  jet: {
    id: 'jet',
    name: 'Jet Arrow',
    archetype: 'thrust',
    tagline: 'DASH CHARGE',
    cooldownMs: 680,
    damage: 27,
    knockback: 0.098,
    recoil: 0,
    weight: 0.93,
    energyCost: 30,
  },
  // Rocket: splash damage plus a launch kick, even straight down.
  rocket: {
    id: 'rocket',
    name: 'Rocket Launcher',
    archetype: 'rocket',
    tagline: 'SPLASH - KICK',
    cooldownMs: 1020,
    damage: 38,
    knockback: 0.108,
    recoil: 0.075,
    weight: 1.1,
    energyCost: 45,
  },
  // Beam: instant piercing lance that lingers as a damaging wall.
  laser: {
    id: 'laser',
    name: 'Laser Cannon',
    archetype: 'beam',
    tagline: 'PIERCE BEAM',
    cooldownMs: 1000,
    damage: 37,
    knockback: 0.092,
    recoil: 0.065,
    weight: 1.06,
    energyCost: 40,
  },
  // Homing: slow crystal that steers into the opponent.
  staff: {
    id: 'staff',
    name: 'Crystal Staff',
    archetype: 'homing',
    tagline: 'HOMING CRYSTAL',
    cooldownMs: 980,
    damage: 36,
    knockback: 0.09,
    recoil: 0.03,
    weight: 1.0,
    energyCost: 39,
  },
};

export const ALL_WEAPON_IDS: WeaponId[] = Object.keys(WEAPON_SPECS) as WeaponId[];

export type PickupType = 'shield' | 'energy' | 'medkit';

export type BlockMaterial = 'wood' | 'ice' | 'snow' | 'stone';

/**
 * Impact hit points per block material. Tough enough that a few stray rounds do
 * not delete the level: wood survives ~4 sidearm bursts, snow/ice crumple
 * sooner, stone soaks far more. Anchored structural stone is treated as bedrock
 * and never breaks (see `BLOCK_INDESTRUCTIBLE`).
 */
export const BLOCK_MAX_HP: Record<BlockMaterial, number> = {
  stone: 150,
  wood: 96,
  snow: 62,
  ice: 48,
};

/** Fraction of max HP a material must lose before it cracks and goes dynamic. */
export const BLOCK_CRACK_RATIO = 0.55;

/** Anchored / pillar stone is bedrock: it dents but never breaks. */
export const BLOCK_INDESTRUCTIBLE_MATERIALS: BlockMaterial[] = ['stone'];
