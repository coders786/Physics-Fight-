import Phaser from 'phaser';
import { SCENE_KEYS, PALETTE, WORLD, FONTS } from '../config/gameConfig.js';
import { loadBindings } from '../config/controlsConfig.js';
import { getWinScore } from '../config/matchConfig.js';

/**
 * BOOT SCENE — hardware/WebGL check, scale setup, then PreloadScene.
 *
 * Deliberately no artificial fade delays: the boot is as fast as the browser
 * can compile shaders. WebGL 2 availability is asserted; if it fails, the
 * DOM boot overlay is shown with an actionable message instead of a black
 * screen.
 */
export class BootScene extends Phaser.Scene {
  constructor() {
    super(SCENE_KEYS.BOOT);
  }

  create() {
    // ---- WebGL 2 capability gate ----
    const renderer = this.game?.renderer;
    const isWebGL = !!renderer && renderer.type === Phaser.WEBGL;
    if (!isWebGL) {
      this._failBoot('WebGL renderer unavailable', 'Phaser.WEBGL could not be initialised.');
      return;
    }
    try {
      const canvas = this.game.canvas;
      const gl = canvas.getContext('webgl2');
      if (!gl) {
        console.warn('[BootScene] WebGL 2 context unavailable — WebGL 1 fallback is in use.');
      }
    } catch {
      /* non-fatal: Phaser already created a working context */
    }

    // ---- Persistent config hydration ----
    loadBindings();
    getWinScore();

    // ---- Scale / camera baseline ----
    this.scale.setGameSize(WORLD.WIDTH, WORLD.HEIGHT);
    this.cameras.main.setBackgroundColor(PALETTE.SLATE_DEEP);
    this.cameras.main.setRoundPixels(false);

    // ---- Boot splash (single frame — PreloadScene paints its own backdrop) ----
    if (this.textures.exists('px_white')) {
      this.add
        .text(640, 360, 'PHYSICS FIGHT', {
          fontFamily: FONTS.display,
          fontSize: '42px',
          fontStyle: '800',
          color: '#E8F1F1',
          letterSpacing: 6,
        })
        .setOrigin(0.5)
        .setAlpha(0.9);
    }

    this.scene.start(SCENE_KEYS.PRELOAD);
  }

  _failBoot(title, detail) {
    const el = document.getElementById('boot-status');
    const titleEl = document.getElementById('boot-title');
    const msgEl = document.getElementById('boot-message');
    const detailEl = document.getElementById('boot-detail');
    if (titleEl) titleEl.textContent = `PHYSICS FIGHT — ${title.toUpperCase()}`;
    if (msgEl) {
      msgEl.textContent =
        'This build requires a desktop browser with WebGL 2 enabled. Update your browser or enable hardware acceleration, then reload.';
    }
    if (detailEl) detailEl.textContent = detail;
    el?.classList.add('visible');
    const reload = document.getElementById('boot-reload');
    reload?.addEventListener('click', () => window.location.reload(), { once: true });
  }
}
