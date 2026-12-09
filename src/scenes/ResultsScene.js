import Phaser from 'phaser';
import { SCENE_KEYS, PALETTE, WORLD, DEPTH, FONTS, PLAYER_ACCENTS } from '../config/gameConfig.js';
import { matchState, getWinScore } from '../config/matchConfig.js';
import { ShutterTransition } from '../ui/ShutterTransition.js';

/**
 * RESULTS SCENE — match winner showcase + REMATCH / MENU.
 *
 * Presented as a 520x340 industrial scorecard framed by the winner's accent.
 * Both 52x52 fighters are drawn at 2x with expression states (winner: confident
 * narrow eyes, loser: X-eyes).
 */
export class ResultsScene extends Phaser.Scene {
  constructor() {
    super(SCENE_KEYS.RESULTS);
  }

  init() {
    this._transitioning = false;
    this._confetti = [];
  }

  create() {
    this.cameras.main.setBackgroundColor(PALETTE.SLATE_DEEP);
    this._audio = this.registry.get('audio');

    this._buildBackdrop();
    this._buildScorecard();
    this._buildButtons();

    this._shutter = new ShutterTransition(this);
    this._shutter.closeInstant();
    this._shutter.open(300);

    this._installKeys();
    this._audio?.play(matchState.winnerId ? 'win' : 'draw');
  }

  /* ------------------------------------------------------------------ */

  _buildBackdrop() {
    const sky = this.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT / 2, 'sky');
    sky.setDepth(DEPTH.SKY);
    sky.setTint(0x7f8f8f);

    const near = this.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT - 10, 'skyline');
    near.setOrigin(0.5, 1);
    near.setDepth(DEPTH.SKYLINE);
    near.setAlpha(0.86);

    const veil = this.add.rectangle(WORLD.WIDTH / 2, WORLD.HEIGHT / 2, WORLD.WIDTH, WORLD.HEIGHT, 0x0b1012, 0.5);
    veil.setDepth(DEPTH.ATMOSPHERE);

    const vig = this.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT / 2, 'vignette');
    vig.setDepth(DEPTH.ATMOSPHERE + 1);
    vig.setAlpha(0.72);

    this.add
      .text(640, 66, 'MATCH COMPLETE', {
        fontFamily: FONTS.display,
        fontSize: '22px',
        fontStyle: '700',
        color: '#9FB4B7',
        letterSpacing: 8,
      })
      .setOrigin(0.5)
      .setDepth(DEPTH.HUD);
  }

  _buildScorecard() {
    const cx = 640;
    const cy = 350;
    const w = 560;
    const h = 372;
    const winnerId = matchState.winnerId;
    const accent = winnerId ? PLAYER_ACCENTS[winnerId] : { color: PALETTE.BRASS, hex: '#D8B05A' };

    // Card.
    const g = this.add.graphics();
    g.setDepth(DEPTH.HUD - 1);
    const chamfer = 10;
    g.fillStyle(PALETTE.SLATE, 0.97);
    g.beginPath();
    g.moveTo(cx - w / 2 + chamfer, cy - h / 2);
    g.lineTo(cx + w / 2, cy - h / 2);
    g.lineTo(cx + w / 2, cy + h / 2 - chamfer);
    g.lineTo(cx + w / 2 - chamfer, cy + h / 2);
    g.lineTo(cx - w / 2, cy + h / 2);
    g.lineTo(cx - w / 2, cy - h / 2 + chamfer);
    g.closePath();
    g.fillPath();
    g.lineStyle(1.5, PALETTE.SLATE_EDGE, 1);
    g.strokePath();

    // Accent cap.
    const cap = this.add.rectangle(cx, cy - h / 2, w, 5, accent.color, 1);
    cap.setDepth(DEPTH.HUD);

    // Winner title.
    const titleText = winnerId ? `PLAYER ${winnerId} TAKES THE MATCH` : 'DRAW';
    const title = this.add
      .text(cx, cy - h / 2 + 38, titleText, {
        fontFamily: FONTS.display,
        fontSize: '32px',
        fontStyle: '800',
        color: winnerId ? accent.hex : '#EAD59A',
        letterSpacing: 3,
      })
      .setOrigin(0.5);
    title.setDepth(DEPTH.HUD + 1);

    // Fighter icons at 2x.
    const iconY = cy - 40;
    // 112px frames + a 64px score need clearance; ±210 keeps them separated.
    const leftX = cx - 210;
    const rightX = cx + 210;

    // Winner/loser layout (draw = both neutral).
    const leftIsWinner = winnerId === 1;
    const rightIsWinner = winnerId === 2;

    const mkIcon = (playerId, x, isWinner) => {
      const shadow = this.add.image(x, iconY + 34, 'shadow_ellipse');
      shadow.setDepth(DEPTH.HUD);
      shadow.setScale(1.2, 0.6);
      shadow.setAlpha(0.5);
      const accentDef = PLAYER_ACCENTS[playerId];
      const frame = this.add
        .rectangle(x, iconY, 104, 104, PALETTE.INK, 0.7)
        .setStrokeStyle(2, isWinner ? accentDef.color : PALETTE.SLATE_EDGE, 1);
      frame.setDepth(DEPTH.HUD);
      const texture = isWinner
        ? `fighter_p${playerId}_idle`
        : winnerId === 0
          ? `fighter_p${playerId}_idle`
          : `fighter_p${playerId}_ko`;
      const icon = this.add.image(x, iconY, texture);
      icon.setDepth(DEPTH.HUD + 1);
      icon.setDisplaySize(96, 96);
      if (isWinner) {
        this.tweens.add({
          targets: icon,
          y: iconY - 5,
          duration: 1400,
          yoyo: true,
          repeat: -1,
          ease: 'Sine.easeInOut',
        });
      }
      return { icon, frame, shadow };
    };

    mkIcon(1, leftX, leftIsWinner);
    mkIcon(2, rightX, rightIsWinner);

    // Final score (big).
    const scoreText = `${matchState.score[1]}  —  ${matchState.score[2]}`;
    this.add
      .text(cx, iconY - 4, scoreText, {
        fontFamily: FONTS.display,
        fontSize: '56px',
        fontStyle: '800',
        color: '#F4FBFA',
        letterSpacing: 2,
      })
      .setOrigin(0.5)
      .setDepth(DEPTH.HUD + 2);

    this.add
      .text(cx, iconY + 42, `FIRST TO ${matchState.winScore}`, {
        fontFamily: FONTS.display,
        fontSize: '14px',
        fontStyle: '600',
        color: '#8FA6A8',
        letterSpacing: 3,
      })
      .setOrigin(0.5)
      .setDepth(DEPTH.HUD + 2);

    // Stats row.
    const statsY = cy + h / 2 - 96;
    const stats = [
      ['ROUNDS', String(matchState.roundsPlayed)],
      ['DRAWS', String(matchState.draws)],
      ['KOs', `${matchState.kos[1]} / ${matchState.kos[2]}`],
    ];
    const spacing = 150;
    stats.forEach(([label, value], i) => {
      const x = cx - spacing + i * spacing;
      this.add
        .text(x, statsY, value, {
          fontFamily: FONTS.display,
          fontSize: '30px',
          fontStyle: '800',
          color: '#E8F1F1',
        })
        .setOrigin(0.5)
        .setDepth(DEPTH.HUD + 2);
      this.add
        .text(x, statsY + 26, label, {
          fontFamily: FONTS.display,
          fontSize: '12px',
          fontStyle: '600',
          color: '#7C9094',
          letterSpacing: 2,
        })
        .setOrigin(0.5)
        .setDepth(DEPTH.HUD + 2);
    });

    // Arena rotation footer. Hide it entirely when no arena was ever built
    // (e.g. jumping straight to Results from the menu), so the panel never
    // shows a bare "ARENAS" label with nothing after it.
    const arenaLine = matchState.arenaHistory.slice(-6).join('  ·  ');
    if (arenaLine) {
      this.add
        .text(cx, cy + h / 2 - 26, `ARENAS  ${arenaLine}`, {
          fontFamily: FONTS.mono,
          fontSize: '10px',
          color: '#5F797C',
        })
        .setOrigin(0.5)
        .setDepth(DEPTH.HUD + 2);
    }

    this._scorecard = { g, cap };
  }

  _buildButtons() {
    this._rematch = this._makeButton(500, 590, 220, 54, 'REMATCH', PALETTE.P1, () => this._rematchMatch());
    this._menu = this._makeButton(780, 590, 220, 54, 'MAIN MENU', PALETTE.SLATE_EDGE_LIGHT, () => this._toMenu());
  }

  _makeButton(x, y, w, h, label, accent, onClick) {
    const bg = this.add.rectangle(x, y, w, h, PALETTE.SLATE_PANEL, 0.96).setDepth(DEPTH.HUD + 3);
    bg.setStrokeStyle(1.5, accent, 1);
    bg.setInteractive({ useHandCursor: true });
    const text = this.add
      .text(x, y, label, {
        fontFamily: FONTS.display,
        fontSize: '24px',
        fontStyle: '800',
        color: '#FFFFFF',
        letterSpacing: 4,
      })
      .setOrigin(0.5)
      .setDepth(DEPTH.HUD + 4);
    bg.on('pointerover', () => {
      bg.setFillStyle(PALETTE.SLATE_EDGE, 1);
      this._audio?.play('hover');
    });
    bg.on('pointerout', () => bg.setFillStyle(PALETTE.SLATE_PANEL, 0.96));
    bg.on('pointerdown', () => {
      this._audio?.play('click');
      onClick();
    });
    return { bg, text };
  }

  _installKeys() {
    if (!this.input?.keyboard) return;
    this.input.keyboard.addCapture(['Enter', 'Escape']);
    this.input.keyboard.on('keydown-ENTER', () => this._rematchMatch());
    this.input.keyboard.on('keydown-SPACE', () => this._rematchMatch());
    this.input.keyboard.on('keydown-ESC', () => this._toMenu());
  }

  _rematchMatch() {
    if (this._transitioning) return;
    this._transitioning = true;
    this._shutter.close(240).then(() => {
      matchState.reset(getWinScore());
      this.scene.start(SCENE_KEYS.ARENA, { fromMenu: false });
    });
  }

  _toMenu() {
    if (this._transitioning) return;
    this._transitioning = true;
    this._audio?.play('ui_back');
    this._shutter.close(220).then(() => {
      matchState.reset(getWinScore());
      this.scene.start(SCENE_KEYS.MENU);
    });
  }

  shutdown() {
    this.input?.keyboard?.removeAllListeners();
    this._shutter?.destroy();
    this.tweens.killAll();
  }
}
