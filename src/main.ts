import Phaser from 'phaser';
import { COLORS } from './game/constants';
import { ArenaScene } from './game/scenes/ArenaScene';
import { ControlsScene } from './game/scenes/ControlsScene';
import { TitleScene } from './game/scenes/TitleScene';

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game-root',
  width: '100%',
  height: '100%',
  backgroundColor: COLORS.SKY_HEX,
  pixelArt: false,
  antialias: true,
  roundPixels: false,
  fps: {
    target: 90,
    min: 30,
    smoothStep: true,
  },
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  physics: {
    default: 'matter',
    matter: {
      gravity: { x: 0, y: 1.9 },
      enableSleeping: true,
      positionIterations: 6,
      velocityIterations: 4,
      constraintIterations: 2,
    },
  },
  scene: [TitleScene, ControlsScene, ArenaScene],
};

const game = new Phaser.Game(config);

// Debug hook (opt-in via ?debug=1) so headless tooling can drive scenes directly.
if (new URLSearchParams(window.location.search).get('debug') === '1') {
  (window as unknown as { __game?: Phaser.Game }).__game = game;
}
