import { DEPTH, FONTS, PLAYER_ACCENTS } from '../config/theme.js';
import { getBindings, codeToLabel } from '../config/controlsConfig.js';

/**
 * GHOST KEYCAPS — teach the controls without a tutorial screen.
 *
 * Spec 1.11 (Super Mario Bros. World 1-1): the first screen teaches through
 * layout rather than text. On round 1 only, a small translucent keycap floats
 * above each fighter showing their jump key, and fades out after 4 seconds —
 * long enough to read, short enough to never clutter a real fight.
 *
 * Rebinding-aware: it reads the live bindings, so a player who remaps jump sees
 * their actual key.
 */
const SHOW_MS = 4000;
const FADE_MS = 600;

export class GhostKeycaps {
  constructor(scene) {
    this.scene = scene;
    this.items = new Map();
    this.elapsedMs = 0;
    this.active = false;
  }

  /** Begin the 4s display. Called once per match, on round 1 only. */
  show() {
    if (this.active) return;
    this.active = true;
    this.elapsedMs = 0;

    const bindings = getBindings();
    for (const playerId of [1, 2]) {
      const accent = PLAYER_ACCENTS[playerId];
      const jumpCode = bindings?.[playerId]?.jump;
      const label = jumpCode ? codeToLabel(jumpCode) : 'JUMP';

      const container = this.scene.add.container(0, 0);
      container.setDepth(DEPTH.FX_FOREGROUND);
      container.setAlpha(0);

      const bg = this.scene.add
        .rectangle(0, 0, 46, 30, 0x0b1012, 0.55)
        .setStrokeStyle(1.5, accent.color, 0.85);
      const cap = this.scene.add
        .text(0, 0, label, {
          fontFamily: FONTS.display,
          fontSize: '15px',
          fontStyle: '700',
          color: '#E8F1F1',
        })
        .setOrigin(0.5);
      const hint = this.scene.add
        .text(0, 24, 'JUMP', {
          fontFamily: FONTS.display,
          fontSize: '9px',
          fontStyle: '600',
          color: '#8FA6A8',
          letterSpacing: 1.4,
        })
        .setOrigin(0.5);

      container.add([bg, cap, hint]);
      this.items.set(playerId, container);
    }

    // Fade in over 200ms.
    for (const container of this.items.values()) {
      this.scene.tweens.add({ targets: container, alpha: 0.92, duration: 200 });
    }
  }

  /**
   * Follow the fighters and time out.
   * @param {Array} fighters
   * @param {number} dt ms
   */
  update(fighters, dt) {
    if (!this.active) return;
    this.elapsedMs += dt;

    // Hover above each fighter's head.
    for (const fighter of fighters ?? []) {
      const container = this.items.get(fighter.playerId);
      if (!container || !fighter.body) continue;
      container.setPosition(fighter.body.position.x, fighter.body.position.y - 52);
    }

    if (this.elapsedMs >= SHOW_MS) {
      this.active = false;
      for (const container of this.items.values()) {
        this.scene.tweens.add({
          targets: container,
          alpha: 0,
          duration: FADE_MS,
          onComplete: () => container.setVisible(false),
        });
      }
    }
  }

  /** Hide immediately (round ended early). */
  hide() {
    if (!this.active) return;
    this.active = false;
    for (const container of this.items.values()) {
      container.setAlpha(0);
      container.setVisible(false);
    }
  }

  destroy() {
    for (const container of this.items.values()) container.destroy();
    this.items.clear();
    this.active = false;
  }
}
