import Phaser from 'phaser';

/**
 * THEME — dependency-free constants shared by every module.
 *
 * Kept separate from gameConfig.js so no scene/system module needs to import
 * the game bootstrap (which would create an import cycle: gameConfig → scenes
 * → systems → theme). gameConfig re-exports these for convenience.
 */

/**
 * Fixed world layout. 1280x720 reference resolution.
 * 22 columns x 58px = 1276px, centred with 2px gutters on both sides.
 * 12 rows x 58px = 696px, centred with 12px gutters top and bottom.
 */
export const WORLD = Object.freeze({
  WIDTH: 1280,
  HEIGHT: 720,
  GRID_COLS: 22,
  GRID_ROWS: 12,
  TILE_SIZE: 58,
  ORIGIN_X: 2,
  /** Grid origin: row 0 starts at y=24 so the top 64px HUD band stays clear. */
  ORIGIN_Y: 24,
  /** 120px below the frame — Smash-style blast zone outside the view. */
  KILL_Y: 840,
  /** No arena tile may be placed in grid row 0 (this band is HUD-owned). */
  HUD_SAFE_HEIGHT: 64,
  BOUNDS_LEFT: -180,
  BOUNDS_RIGHT: 1460,
  DEFAULT_WIN_SCORE: 5,
});

/** Render depth layers. Nothing in the game draws outside 0..100. */
export const DEPTH = Object.freeze({
  SKY: 0,
  SKYLINE: 10,
  ATMOSPHERE: 20,
  ARENA_BG: 30,
  ARENA_STRUCT: 40,
  SHADOWS: 45,
  DYNAMIC_OBJ: 50,
  FIGHTER_TRAIL: 58,
  FIGHTERS: 60,
  PROJECTILES: 70,
  FX_FOREGROUND: 80,
  HUD: 90,
  TRANSITION: 100,
});

/** Industrial palette — shared by Canvas texture baking and Phaser UI alike. */
export const PALETTE = Object.freeze({
  SKY: 0x3b9a93,
  SKY_HEX: '#3B9A93',
  SKY_DARK: 0x2f807a,
  SKY_LIGHT: 0x56b3ab,
  SKYLINE: 0x338d86,
  SKYLINE_FAR: 0x3f9d95,
  ABYSS: 0x194142,
  VOID: 0x0b1012,
  SLATE_DEEP: 0x0d1316,
  SLATE: 0x12191c,
  SLATE_PANEL: 0x1a2429,
  SLATE_EDGE: 0x243036,
  SLATE_EDGE_LIGHT: 0x33454d,
  INK: 0x0b1012,
  WHITE: 0xffffff,
  OFF_WHITE: 0xe8f1f1,
  MUTED: 0x9fb4b7,
  P1: 0x6b6be8,
  P1_LIGHT: 0x8d8df2,
  P1_DARK: 0x4343a8,
  P2: 0xee6b5b,
  P2_LIGHT: 0xf48d80,
  P2_DARK: 0xa83e33,
  BRASS: 0xd8b05a,
  AMBER: 0xe0a13b,
  RED: 0xd8503f,
  GREEN: 0x5fbf77,
  ICE: 0x6ba4cc,
  WOOD: 0xa97b4b,
  STONE: 0x8b949a,
  STEEL: 0x6d7b82,
});

export const PLAYER_ACCENTS = Object.freeze({
  1: { color: PALETTE.P1, light: PALETTE.P1_LIGHT, dark: PALETTE.P1_DARK, hex: '#6B6BE8' },
  2: { color: PALETTE.P2, light: PALETTE.P2_LIGHT, dark: PALETTE.P2_DARK, hex: '#EE6B5B' },
});

export const FONTS = Object.freeze({
  display: '"Barlow Condensed", "Arial Narrow", "Trebuchet MS", sans-serif',
  body: '"Barlow", "Trebuchet MS", sans-serif',
  mono: 'ui-monospace, "SFMono-Regular", Consolas, monospace',
});

export const SCENE_KEYS = Object.freeze({
  BOOT: 'BootScene',
  PRELOAD: 'PreloadScene',
  MENU: 'MenuScene',
  CONTROLS: 'ControlsScene',
  ARENA: 'ArenaScene',
  RESULTS: 'ResultsScene',
});

/** Renderer type constant mirror — avoids importing Phaser for a number. */
export const WEBGL_RENDERER = Phaser.WEBGL;
