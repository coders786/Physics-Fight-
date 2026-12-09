import { DEPTH, FONTS, PLAYER_ACCENTS, WORLD } from '../config/theme.js';
import { clamp } from '../utils/MathUtils.js';

/**
 * OFF-SCREEN INDICATOR — Smash-style edge arrows for fighters outside the frame.
 *
 * KILL_Y sits 120px below the view, so a fighter can fall out of sight while
 * still alive. Without an indicator the other player has no idea where they are
 * and the round reads as a bug. Each living fighter that leaves the frame gets a
 * small chevron pinned to the nearest screen edge, in their colour, pointing
 * toward them.
 *
 * Visual only: reads fighter positions, never writes to a Matter body.
 */
export class OffScreenIndicator {
  constructor(scene) {
    this.scene = scene;
    this.items = new Map();

    for (const playerId of [1, 2]) {
      const accent = PLAYER_ACCENTS[playerId];
      const container = scene.add.container(0, 0);
      container.setDepth(DEPTH.HUD - 1);
      container.setVisible(false);

      const halo = scene.add.circle(0, 0, 22, accent.color, 0.26);
      // Triangle points "up"; rotation aims it at the fighter.
      const arrow = scene.add.triangle(0, 0, 0, -14, 13, 9, -13, 9, accent.color, 1);
      arrow.setStrokeStyle(2, 0x0b1012, 0.6);
      // Label sits below the chevron so both stay legible at the frame edge.
      const tag = scene.add
        .text(0, 21, `P${playerId}`, {
          fontFamily: FONTS.display,
          fontSize: '12px',
          fontStyle: '800',
          color: '#F4FBFA',
        })
        .setOrigin(0.5);
      tag.setShadow(0, 1, 'rgba(11,16,18,0.9)', 3);

      container.add([halo, arrow, tag]);
      this.items.set(playerId, { container, arrow, halo, tag });
    }
  }

  /**
   * @param {Array} fighters
   */
  update(fighters) {
    const margin = 28;
    // Keep the chevron clear of the HUD band at the top.
    const topInset = 96;

    for (const fighter of fighters ?? []) {
      const item = this.items.get(fighter.playerId);
      if (!item) continue;

      const pos = fighter.body?.position;
      const offScreen =
        !fighter.eliminated &&
        pos &&
        (pos.x < -4 || pos.x > WORLD.WIDTH + 4 || pos.y > WORLD.HEIGHT + 4 || pos.y < -4);

      if (!offScreen) {
        if (item.container.visible) item.container.setVisible(false);
        continue;
      }

      const x = clamp(pos.x, margin, WORLD.WIDTH - margin);
      const y = clamp(pos.y, topInset, WORLD.HEIGHT - margin);

      item.container.setVisible(true);
      item.container.setPosition(x, y);

      // Point at the fighter from the clamped position.
      const angle = Math.atan2(pos.y - y, pos.x - x);
      item.arrow.setRotation(angle + Math.PI / 2);
      // Keep the label upright while the chevron rotates.
      item.tag.setRotation(0);

      // Gentle pulse so it is impossible to miss without being distracting.
      item.halo.setScale(0.86 + Math.sin(performance.now() * 0.006) * 0.14);
    }
  }

  destroy() {
    for (const item of this.items.values()) item.container.destroy();
    this.items.clear();
  }
}
