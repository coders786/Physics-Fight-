import Phaser from 'phaser';
import { sound } from '../audio';
import {
  createPixelText,
  createViewportBackdrop,
  drawArenaBackdrop,
  fitWorldCamera,
} from '../backdrop';
import { COLORS, GAME_HEIGHT, GAME_WIDTH } from '../constants';
import { playShutterReveal, transitionWithShutter } from '../shutter';
import { ensureGameTextures } from '../textures';

interface TitlePropDef {
  key: string;
  w: number;
  h: number;
  mass: number;
  restitution: number;
}

const TITLE_PROP_POOL: TitlePropDef[] = [
  { key: 'block_wood', w: 58, h: 58, mass: 3.5, restitution: 0.2 },
  { key: 'prop_piano', w: 92, h: 72, mass: 7.5, restitution: 0.15 },
  { key: 'weapon_sniper', w: 50, h: 18, mass: 1.8, restitution: 0.35 },
  { key: 'weapon_handgun', w: 26, h: 18, mass: 1.1, restitution: 0.4 },
  { key: 'prop_rpg', w: 58, h: 22, mass: 2.2, restitution: 0.3 },
  { key: 'prop_pan', w: 48, h: 20, mass: 2.0, restitution: 0.35 },
  { key: 'icon_p1', w: 42, h: 42, mass: 2.8, restitution: 0.3 },
  { key: 'prop_fist', w: 64, h: 56, mass: 4.5, restitution: 0.25 },
];

export class TitleScene extends Phaser.Scene {
  private fallingProps: Phaser.Physics.Matter.Image[] = [];
  private spawnElapsed = 0;

  constructor() {
    super({ key: 'TitleScene' });
  }

  public create(data?: { shutterReveal?: boolean }): void {
    document.body.dataset.state = 'title';
    ensureGameTextures(this);
    fitWorldCamera(this);
    createViewportBackdrop(this, { mode: 'grounded' });
    drawArenaBackdrop(this, -100);
    playShutterReveal(this, data);

    // Check ?autostart=1 for automated testability
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      this.scene.start('ArenaScene', { p1Score: 0, p2Score: 0 });
      return;
    }

    this.matter.world.setGravity(0, 1.05);
    this.fallingProps = [];
    this.spawnElapsed = 0;

    // Upper 35% Logo: PHYSICS / full-width black divider / [P2] FIGHT [P1]
    createPixelText(this, GAME_WIDTH / 2, 74, 'PHYSICS', {
      fontSize: 78,
      shadowOffset: 5,
      strokeThickness: 8,
    }).setDepth(5);

    const divider = this.add.graphics().setDepth(5);
    divider.fillStyle(COLORS.BLACK, 1);
    divider.fillRect(-2400, 126, GAME_WIDTH + 4800, 10);

    createPixelText(this, GAME_WIDTH / 2, 184, 'FIGHT', {
      fontSize: 76,
      shadowOffset: 5,
      strokeThickness: 8,
    }).setDepth(5);

    // Flanked immediately by P2 (left) and P1 (right) square icons
    const p2Icon = this.add.image(GAME_WIDTH / 2 - 176, 184, 'icon_p2').setDisplaySize(46, 46).setDepth(5);
    p2Icon.setAngle(-8);
    const p1Icon = this.add.image(GAME_WIDTH / 2 + 176, 184, 'icon_p1').setDisplaySize(46, 46).setDepth(5);
    p1Icon.setAngle(8);

    // PLAY stacked vertically above CONTROLS
    const playBtn = createPixelText(this, GAME_WIDTH / 2, 326, 'PLAY', {
      fontSize: 54,
      shadowOffset: 4,
      strokeThickness: 7,
    })
      .setDepth(15)
      .setInteractive({ useHandCursor: true });

    const controlsBtn = createPixelText(this, GAME_WIDTH / 2, 476, 'CONTROLS', {
      fontSize: 44,
      shadowOffset: 4,
      strokeThickness: 7,
    })
      .setDepth(10) // Tumbling V-pit objects (depth 20) overlap CONTROLS text layer
      .setInteractive({ useHandCursor: true });

    const goPlay = () => {
      sound.unlock();
      sound.pickup();
      transitionWithShutter(this, 'ArenaScene', { p1Score: 0, p2Score: 0 });
    };

    const goControls = () => {
      sound.unlock();
      sound.jump();
      transitionWithShutter(this, 'ControlsScene');
    };

    let selectedIndex = 0; // 0 = PLAY, 1 = CONTROLS
    const updateMenuFocus = () => {
      playBtn.setColor(selectedIndex === 0 ? '#ffe633' : '#ffffff');
      playBtn.setScale(selectedIndex === 0 ? 1.07 : 1);
      controlsBtn.setColor(selectedIndex === 1 ? '#ffe633' : '#ffffff');
      controlsBtn.setScale(selectedIndex === 1 ? 1.07 : 1);
    };
    updateMenuFocus();

    playBtn.on('pointerover', () => {
      selectedIndex = 0;
      updateMenuFocus();
    });
    playBtn.on('pointerout', () => {
      updateMenuFocus();
    });
    playBtn.on('pointerdown', goPlay);

    controlsBtn.on('pointerover', () => {
      selectedIndex = 1;
      updateMenuFocus();
    });
    controlsBtn.on('pointerout', () => {
      updateMenuFocus();
    });
    controlsBtn.on('pointerdown', goControls);

    const toggleSelection = () => {
      selectedIndex = selectedIndex === 0 ? 1 : 0;
      sound.jump();
      updateMenuFocus();
    };
    const confirmSelection = () => {
      if (selectedIndex === 0) goPlay();
      else goControls();
    };

    this.input.keyboard?.on('keydown-W', toggleSelection);
    this.input.keyboard?.on('keydown-S', toggleSelection);
    this.input.keyboard?.on('keydown-UP', toggleSelection);
    this.input.keyboard?.on('keydown-DOWN', toggleSelection);
    this.input.keyboard?.on('keydown-ENTER', confirmSelection);
    this.input.keyboard?.on('keydown-SPACE', confirmSelection);

    // Bottom V-Funnel: two dark slate-teal (#215754) symmetrical ~45° slopes extending seamlessly to all viewport edges
    const funnelTopY = 230;
    const funnelGfx = this.add.graphics().setDepth(22);
    funnelGfx.fillStyle(COLORS.FUNNEL, 1);
    // Left half + bottom-left fill
    funnelGfx.beginPath();
    funnelGfx.moveTo(-2400, funnelTopY);
    funnelGfx.lineTo(0, funnelTopY);
    funnelGfx.lineTo(GAME_WIDTH / 2, GAME_HEIGHT);
    funnelGfx.lineTo(GAME_WIDTH / 2, GAME_HEIGHT + 2400);
    funnelGfx.lineTo(-2400, GAME_HEIGHT + 2400);
    funnelGfx.closePath();
    funnelGfx.fillPath();
    // Right half + bottom-right fill
    funnelGfx.beginPath();
    funnelGfx.moveTo(GAME_WIDTH + 2400, funnelTopY);
    funnelGfx.lineTo(GAME_WIDTH, funnelTopY);
    funnelGfx.lineTo(GAME_WIDTH / 2, GAME_HEIGHT);
    funnelGfx.lineTo(GAME_WIDTH / 2, GAME_HEIGHT + 2400);
    funnelGfx.lineTo(GAME_WIDTH + 2400, GAME_HEIGHT + 2400);
    funnelGfx.closePath();
    funnelGfx.fillPath();
    // Crisp black top rim line along both V slopes
    funnelGfx.lineStyle(4, COLORS.BLACK, 1);
    funnelGfx.beginPath();
    funnelGfx.moveTo(-2400, funnelTopY);
    funnelGfx.lineTo(0, funnelTopY);
    funnelGfx.lineTo(GAME_WIDTH / 2, GAME_HEIGHT);
    funnelGfx.lineTo(GAME_WIDTH, funnelTopY);
    funnelGfx.lineTo(GAME_WIDTH + 2400, funnelTopY);
    funnelGfx.strokePath();

    // Matching Matter.js static sloped walls + bottom pocket
    this.createSlopeWall(0, funnelTopY, GAME_WIDTH / 2, GAME_HEIGHT);
    this.createSlopeWall(GAME_WIDTH / 2, GAME_HEIGHT, GAME_WIDTH, funnelTopY);
    this.matter.add.rectangle(GAME_WIDTH / 2, GAME_HEIGHT + 24, GAME_WIDTH, 48, {
      isStatic: true,
      friction: 0.4,
    });
    this.matter.add.rectangle(-20, GAME_HEIGHT / 2, 40, GAME_HEIGHT * 2, { isStatic: true });
    this.matter.add.rectangle(GAME_WIDTH + 20, GAME_HEIGHT / 2, 40, GAME_HEIGHT * 2, {
      isStatic: true,
    });

    // Seed initial falling objects immediately so Title screen looks alive on frame 1
    for (let i = 0; i < 6; i++) {
      this.spawnRandomProp(120 + i * 50);
    }

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.keyboard?.removeAllListeners();
      for (const p of this.fallingProps) {
        if (p && p.scene) p.destroy();
      }
      this.fallingProps.length = 0;
    });
  }

  private createSlopeWall(x1: number, y1: number, x2: number, y2: number): void {
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    const len = Math.hypot(x2 - x1, y2 - y1);
    const angle = Math.atan2(y2 - y1, x2 - x1);
    this.matter.add.rectangle(cx, cy, len, 40, {
      isStatic: true,
      angle,
      friction: 0.25,
      restitution: 0.2,
    });
  }

  private spawnRandomProp(startY = -60): void {
    const def = TITLE_PROP_POOL[Math.floor(Math.random() * TITLE_PROP_POOL.length)];
    const x = Phaser.Math.Between(240, GAME_WIDTH - 240);
    if (this.fallingProps.length >= 16) {
      const recycled = this.fallingProps.shift()!;
      if (recycled && recycled.scene) {
        recycled.setTexture(def.key);
        recycled.setDisplaySize(def.w, def.h);
        recycled.setPosition(x, startY);
        recycled.setAngle(Phaser.Math.Between(0, 360));
        recycled.setAwake();
        recycled.setAngularVelocity((Math.random() - 0.5) * 0.14);
        recycled.setVelocity((Math.random() - 0.5) * 3, Math.random() * 2);
        this.fallingProps.push(recycled);
        return;
      }
    }
    const img = this.matter.add.image(x, startY, def.key, undefined, {
      restitution: def.restitution,
      friction: 0.35,
      frictionAir: 0.008,
      density: 0.002 * def.mass,
      sleepThreshold: 40,
    });
    img.setDisplaySize(def.w, def.h);
    img.setDepth(20); // Overlaps CONTROLS text layer!
    img.setAngularVelocity((Math.random() - 0.5) * 0.14);
    img.setVelocity((Math.random() - 0.5) * 3, Math.random() * 2);
    this.fallingProps.push(img);
  }

  public update(_time: number, delta: number): void {
    this.spawnElapsed += delta;
    if (this.spawnElapsed >= 650) {
      this.spawnElapsed = 0;
      this.spawnRandomProp(-60);
    }
  }
}
