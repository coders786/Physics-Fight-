import Phaser from 'phaser';
import { sound } from '../audio';
import {
  createPixelText,
  createReturnButton,
  createViewportBackdrop,
  drawArenaBackdrop,
  fitWorldCamera,
} from '../backdrop';
import { COLORS, GAME_HEIGHT, GAME_WIDTH } from '../constants';
import { playShutterReveal, transitionWithShutter } from '../shutter';
import { ensureGameTextures } from '../textures';

interface FallingCrate {
  sprite: Phaser.GameObjects.Image;
  vy: number;
  vr: number;
}

export class ControlsScene extends Phaser.Scene {
  private bgCrates: FallingCrate[] = [];
  private spawnTimer = 0;

  constructor() {
    super({ key: 'ControlsScene' });
  }

  public create(data?: { shutterReveal?: boolean }): void {
    document.body.dataset.state = 'controls';
    ensureGameTextures(this);
    fitWorldCamera(this);
    createViewportBackdrop(this, { mode: 'grounded' });
    drawArenaBackdrop(this, -100);
    playShutterReveal(this, data);
    this.bgCrates = [];
    this.spawnTimer = 0;

    // Seed a few ambient rotating crates behind the panels
    for (let i = 0; i < 6; i++) {
      this.spawnBgCrate(Phaser.Math.Between(40, GAME_HEIGHT - 80));
    }

    // Two black-bordered dark slate-teal (#4B6B6A) panels centered side-by-side
    this.drawPlayerPanel({
      cx: 345,
      cy: 345,
      title: 'Player 1',
      iconKey: 'icon_p1',
      keycapColor: COLORS.P1_KEYCAP,
      moveLabels: { up: 'W', left: 'A', down: 'S', right: 'D' },
      dashKey: 'E',
      shootKey: 'R',
    });

    this.drawPlayerPanel({
      cx: 931,
      cy: 345,
      title: 'Player 2',
      iconKey: 'icon_p2',
      keycapColor: COLORS.P2_KEYCAP,
      moveLabels: { up: '↑', left: '←', down: '↓', right: '→' },
      dashKey: 'O',
      shootKey: 'P',
    });

    // Movement primer: the platforming layer is physics-driven, so the rules
    // that matter (variable jump, wall kick, low ice grip) are spelled out.
    const tipStyle = { fontSize: 19, color: '#ffe633', shadowOffset: 3, strokeThickness: 5 };
    createPixelText(
      this,
      GAME_WIDTH / 2,
      588,
      'TAP JUMP = HOP  \u00b7  HOLD = FULL HEIGHT  \u00b7  JUMP AT A WALL, THEN JUMP AGAIN = WALL KICK',
      tipStyle
    ).setDepth(12);
    createPixelText(
      this,
      GAME_WIDTH / 2,
      618,
      'ICE HAS NO GRIP - KEEP YOUR MOMENTUM  \u00b7  DASHING THROUGH A WALL BREAKS IT',
      tipStyle
    ).setDepth(12);

    createReturnButton(this, () => {
      sound.jump();
      transitionWithShutter(this, 'TitleScene');
    });

    const goBack = () => {
      sound.jump();
      transitionWithShutter(this, 'TitleScene');
    };
    this.input.keyboard?.on('keydown-ESC', goBack);
    this.input.keyboard?.on('keydown-BACKSPACE', goBack);
    this.input.keyboard?.on('keydown-ENTER', goBack);
    this.input.keyboard?.on('keydown-SPACE', goBack);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.keyboard?.removeAllListeners();
      this.bgCrates.length = 0;
    });
  }

  private drawPlayerPanel(cfg: {
    cx: number;
    cy: number;
    title: string;
    iconKey: string;
    keycapColor: number;
    moveLabels: { up: string; left: string; down: string; right: string };
    dashKey: string;
    shootKey: string;
  }): void {
    const w = 480;
    const h = 410;
    const left = cfg.cx - w / 2;
    const top = cfg.cy - h / 2;

    const panel = this.add.graphics().setDepth(10);
    // Drop shadow
    panel.fillStyle(0x000000, 0.35);
    panel.fillRect(left + 8, top + 8, w, h);
    // Black border + slate-teal fill
    panel.fillStyle(COLORS.BLACK, 1);
    panel.fillRect(left, top, w, h);
    panel.fillStyle(COLORS.PANEL, 1);
    panel.fillRect(left + 5, top + 5, w - 10, h - 10);

    // Header: Player 1/2 + square icon
    createPixelText(this, cfg.cx - 32, top + 46, cfg.title, {
      fontSize: 34,
      shadowOffset: 3,
      strokeThickness: 5,
    }).setDepth(12);
    this.add.image(cfg.cx + 106, top + 46, cfg.iconKey).setDisplaySize(46, 46).setDepth(12);

    // Divider line inside panel
    panel.fillStyle(COLORS.BLACK, 1);
    panel.fillRect(left + 24, top + 86, w - 48, 4);

    // WASD / Arrow cluster on left side of panel
    const clusterX = left + 125;
    const clusterY = top + 185;
    const capSize = 46;
    const gap = 52;
    this.drawKeycap(clusterX, clusterY - gap, capSize, cfg.moveLabels.up, cfg.keycapColor);
    this.drawKeycap(clusterX - gap, clusterY, capSize, cfg.moveLabels.left, cfg.keycapColor);
    this.drawKeycap(clusterX, clusterY, capSize, cfg.moveLabels.down, cfg.keycapColor);
    this.drawKeycap(clusterX + gap, clusterY, capSize, cfg.moveLabels.right, cfg.keycapColor);

    // Dash keycap (middle-bottom left) & Shoot keycap (bottom-left)
    const dashX = left + 100;
    const dashY = top + 288;
    this.drawKeycap(dashX, dashY, capSize, cfg.dashKey, cfg.keycapColor);

    const shootX = left + 100;
    const shootY = top + 356;
    this.drawKeycap(shootX, shootY, capSize, cfg.shootKey, cfg.keycapColor);

    // Thin white diagonal pointer lines + lowercase labels on right side
    const labelX = left + 350;
    const lines = this.add.graphics().setDepth(12);
    lines.lineStyle(2, COLORS.WHITE, 0.95);

    // Move pointer
    lines.beginPath();
    lines.moveTo(clusterX + 82, clusterY - 14);
    lines.lineTo(labelX - 58, clusterY - 38);
    lines.strokePath();
    createPixelText(this, labelX, clusterY - 40, 'move', {
      fontSize: 28,
      shadowOffset: 3,
      strokeThickness: 5,
    }).setDepth(12);

    // Dash pointer
    lines.beginPath();
    lines.moveTo(dashX + 30, dashY - 4);
    lines.lineTo(labelX - 58, dashY - 18);
    lines.strokePath();
    createPixelText(this, labelX, dashY - 20, 'dash', {
      fontSize: 28,
      shadowOffset: 3,
      strokeThickness: 5,
    }).setDepth(12);

    // Shoot pointer
    lines.beginPath();
    lines.moveTo(shootX + 30, shootY - 4);
    lines.lineTo(labelX - 66, shootY - 16);
    lines.strokePath();
    createPixelText(this, labelX, shootY - 18, 'shoot', {
      fontSize: 28,
      shadowOffset: 3,
      strokeThickness: 5,
    }).setDepth(12);
  }

  private drawKeycap(x: number, y: number, size: number, label: string, fillColor: number): void {
    const g = this.add.graphics().setDepth(12);
    const half = size / 2;
    g.fillStyle(COLORS.BLACK, 1);
    g.fillRect(x - half, y - half, size, size);
    g.fillStyle(fillColor, 1);
    g.fillRect(x - half + 3, y - half + 3, size - 6, size - 6);
    // Subtle inner top highlight
    g.fillStyle(COLORS.WHITE, 0.14);
    g.fillRect(x - half + 3, y - half + 3, size - 6, 4);

    createPixelText(this, x, y, label, {
      fontSize: 22,
      shadowOffset: 2,
      strokeThickness: 4,
    }).setDepth(13);
  }

  private spawnBgCrate(startY = -60): void {
    const x = Phaser.Math.Between(60, GAME_WIDTH - 60);
    const sprite = this.add.image(x, startY, 'block_wood').setDisplaySize(58, 58).setDepth(-20);
    sprite.setAngle(Phaser.Math.Between(0, 360));
    this.bgCrates.push({
      sprite,
      vy: Phaser.Math.FloatBetween(85, 145),
      vr: Phaser.Math.FloatBetween(-45, 45),
    });
  }

  public update(_time: number, delta: number): void {
    const dt = Math.min(delta / 1000, 0.05);
    this.spawnTimer += delta;
    if (this.spawnTimer >= 550 && this.bgCrates.length < 16) {
      this.spawnTimer = 0;
      this.spawnBgCrate(-160);
    }

    for (let i = 0; i < this.bgCrates.length; i++) {
      const c = this.bgCrates[i];
      c.sprite.y += c.vy * dt;
      c.sprite.angle += c.vr * dt;
      if (c.sprite.y > GAME_HEIGHT + 180) {
        c.sprite.y = -160;
        c.sprite.x = Phaser.Math.Between(60, GAME_WIDTH - 60);
      }
    }
  }
}
