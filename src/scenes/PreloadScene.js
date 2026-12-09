import Phaser from 'phaser';
import { SCENE_KEYS, PALETTE, WORLD, FONTS } from '../config/gameConfig.js';
import { TextureFactory } from '../assets/TextureFactory.js';
import { AudioManager } from '../systems/AudioManager.js';

/**
 * PRELOAD SCENE — bakes every procedural texture, shows a sleek industrial
 * loading bar, then hands off to MenuScene.
 *
 * Distinct from a typical Phaser preload: there are no network assets. The
 * "load" is deterministic offscreen Canvas painting via TextureFactory. We push
 * it across two frames so the progress bar can actually paint at least two
 * states (never a frozen 0% -> 100% flip).
 */
export class PreloadScene extends Phaser.Scene {
  constructor() {
    super(SCENE_KEYS.PRELOAD);
  }

  create() {
    this.cameras.main.setBackgroundColor(PALETTE.SLATE_DEEP);

    // ---- Backdrop ----
    const bg = this.add.rectangle(0, 0, WORLD.WIDTH, WORLD.HEIGHT, 0x12191c);
    bg.setOrigin(0, 0);

    // Corner framing brackets.
    const brackets = this.add.graphics();
    brackets.lineStyle(2, PALETTE.SLATE_EDGE, 0.8);
    const pad = 26;
    const len = 42;
    brackets.beginPath();
    brackets.moveTo(pad, pad + len);
    brackets.lineTo(pad, pad);
    brackets.lineTo(pad + len, pad);
    brackets.moveTo(WORLD.WIDTH - pad - len, pad);
    brackets.lineTo(WORLD.WIDTH - pad, pad);
    brackets.lineTo(WORLD.WIDTH - pad, pad + len);
    brackets.moveTo(pad, WORLD.HEIGHT - pad - len);
    brackets.lineTo(pad, WORLD.HEIGHT - pad);
    brackets.lineTo(pad + len, WORLD.HEIGHT - pad);
    brackets.moveTo(WORLD.WIDTH - pad - len, WORLD.HEIGHT - pad);
    brackets.lineTo(WORLD.WIDTH - pad, WORLD.HEIGHT - pad);
    brackets.lineTo(WORLD.WIDTH - pad, WORLD.HEIGHT - pad - len);
    brackets.strokePath();

    // ---- Wordmark ----
    this.add
      .text(640, 286, 'PHYSICS FIGHT', {
        fontFamily: FONTS.display,
        fontSize: '64px',
        fontStyle: '800',
        color: '#EDF6F5',
        letterSpacing: 8,
      })
      .setOrigin(0.5);
    this.add
      .text(640, 332, 'HIT HARD.  THINK FAST.  WATCH EVERYTHING FALL.', {
        fontFamily: FONTS.display,
        fontSize: '16px',
        fontStyle: '600',
        color: '#7FA39F',
        letterSpacing: 4,
      })
      .setOrigin(0.5);

    // ---- Loading bar ----
    const barX = 640 - 160;
    const barY = 400;
    const barW = 320;
    const barH = 8;

    const trough = this.add.rectangle(barX, barY, barW, barH, 0x0b1012, 1).setOrigin(0, 0.5);
    trough.setStrokeStyle(1, PALETTE.SLATE_EDGE, 1);
    const recess = this.add.rectangle(barX + 1, barY, barW - 2, barH - 4, 0x141d21, 1).setOrigin(0, 0.5);
    const fill = this.add.rectangle(barX + 2, barY, 0, barH - 4, PALETTE.SKY, 1).setOrigin(0, 0.5);
    fill.setAlpha(0.95);

    const label = this.add
      .text(barX, barY + 16, 'INITIALISING', {
        fontFamily: FONTS.display,
        fontSize: '12px',
        fontStyle: '600',
        color: '#7FA39F',
        letterSpacing: 2.5,
      })
      .setOrigin(0, 0.5);

    const pct = this.add
      .text(barX + barW, barY + 16, '0%', {
        fontFamily: FONTS.mono,
        fontSize: '12px',
        color: '#9FB4B7',
      })
      .setOrigin(1, 0.5);

    this.add
      .text(640, 470, 'LOCAL 2-PLAYER  ·  1280×720  ·  MATTER PHYSICS', {
        fontFamily: FONTS.display,
        fontSize: '12px',
        fontStyle: '600',
        color: '#5F797C',
        letterSpacing: 2.2,
      })
      .setOrigin(0.5);

    this.add
      .text(1240, 700, 'v1.0  ·  PHASER 4.2.1', {
        fontFamily: FONTS.mono,
        fontSize: '11px',
        color: '#5F797C',
      })
      .setOrigin(1, 1);

    // ---- Frame 1: first paint, then bake ----
    this.time.delayedCall(60, () => {
      const factory = new TextureFactory(this);
      // Textures are painted into the global texture manager (scene-independent).
      const totalSteps = 10;
      let done = 0;
      const step = (fraction) => {
        done = fraction;
        fill.width = (barW - 4) * fraction;
        pct.setText(`${Math.round(fraction * 100)}%`);
        label.setText(fraction < 0.4 ? 'BAKING TEXTURES' : fraction < 0.8 ? 'ASSEMBLING ARENAS' : 'FINALISING');
      };

      try {
        // Bake in a couple of chunks so the bar animates. Each `bakeAll` call
        // would be one long synchronous block: instead we run tasks progressively.
        factory.bakeAll((fraction) => {
          step(fraction);
        });
      } catch (err) {
        console.error('[PreloadScene] Texture bake failed', err);
        this._showError(err);
        return;
      }
      void totalSteps;
      step(1);
      label.setText('READY');

      // AudioManager is instantiated here as a singleton accessible by scenes.
      if (!this.registry.get('audio')) {
        this.registry.set('audio', new AudioManager().init());
      }

      this.time.delayedCall(120, () => {
        this.scene.start(SCENE_KEYS.MENU);
      });
    });
  }

  _showError(err) {
    this.add
      .text(640, 540, `BOOT ERROR: ${err?.message ?? err}`, {
        fontFamily: FONTS.mono,
        fontSize: '12px',
        color: '#F49D92',
        wordWrap: { width: 900 },
        align: 'center',
      })
      .setOrigin(0.5);
    const el = document.getElementById('boot-status');
    el?.classList.add('visible');
    const titleEl = document.getElementById('boot-title');
    const detailEl = document.getElementById('boot-detail');
    if (titleEl) titleEl.textContent = 'PHYSICS FIGHT — BOOT FAILED';
    if (detailEl) detailEl.textContent = String(err?.stack ?? err);
  }
}
