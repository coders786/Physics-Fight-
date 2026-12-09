import Phaser from 'phaser';
import { PHYSICS_CONFIG } from './physicsConfig.js';
import { WORLD, DEPTH, PALETTE, PLAYER_ACCENTS, FONTS, SCENE_KEYS,  } from './theme.js';
import { BootScene } from '../scenes/BootScene.js';
import { PreloadScene } from '../scenes/PreloadScene.js';
import { MenuScene } from '../scenes/MenuScene.js';
import { ControlsScene } from '../scenes/ControlsScene.js';
import { ArenaScene } from '../scenes/ArenaScene.js';
import { ResultsScene } from '../scenes/ResultsScene.js';

// Re-exported so callers can import everything game-related from one place.
export { WORLD, DEPTH, PALETTE, PLAYER_ACCENTS, FONTS, SCENE_KEYS };

/**
 * Phaser 4.2.1 ("Giedi") bootstrap.
 *
 * - WEBGL-only renderer with the v4 Render Node architecture.
 * - Matter physics, stepped manually at a fixed 60Hz by PhysicsManager.
 * - Scale.FIT keeps the 1280x720 reference frame letterboxed and centred.
 */
export function createGameConfig(parentId = 'game-root') {
  return {
    type: Phaser.WEBGL,
    parent: parentId,
    width: WORLD.WIDTH,
    height: WORLD.HEIGHT,
    backgroundColor: PALETTE.SKY_HEX,
    antialias: true,
    roundPixels: false,
    powerPreference: 'high-performance',
    transparent: false,
    banner: false,
    fps: {
      target: 60,
      min: 20,
      smoothStep: true,
    },
    scale: {
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
      width: WORLD.WIDTH,
      height: WORLD.HEIGHT,
    },
    physics: {
      default: 'matter',
      matter: {
        gravity: { x: 0, y: PHYSICS_CONFIG.GRAVITY_Y },
        enableSleeping: true,
        positionIterations: PHYSICS_CONFIG.POSITION_ITERATIONS,
        velocityIterations: PHYSICS_CONFIG.VELOCITY_ITERATIONS,
        constraintIterations: PHYSICS_CONFIG.CONSTRAINT_ITERATIONS,
        // Driven manually by PhysicsManager's fixed 60Hz accumulator.
        autoUpdate: false,
        debug: false,
      },
    },
    audio: {
      disableWebAudio: false,
      noAudio: false,
    },
    render: {
      powerPreference: 'high-performance',
      antialias: true,
      roundPixels: false,
      desynchronized: false,
    },
    scene: [BootScene, PreloadScene, MenuScene, ControlsScene, ArenaScene, ResultsScene],
  };
}
