import { DEPTH, FONTS } from '../config/theme.js';
import { STATUS_CONFIG } from '../config/combatConfig.js';
import { clamp } from '../utils/MathUtils.js';

/**
 * STATUS BAR (spec 3.10) — status tags + dash meter under the weapon plate.
 *
 * Each active status draws a tag (BURN / CAGED / SHIELD / OVERDRIVE) with a
 * thin underline that drains left-to-right over the effect's remaining time, so
 * "how long do I have" is readable at a glance without a separate timer.
 *
 * The dash meter lives here too: it turns yellow while Overdrive is active,
 * which is the only visual coupling between the two.
 */
const TAGS = [
  { key: 'burn', text: 'BURN', colour: 0xf2a23c },
  { key: 'caged', text: 'CAGED', colour: 0xa9764a },
  { key: 'shielded', text: 'SHIELD', colour: 0x63e6f2 },
  { key: 'overdrive', text: 'OVERDRIVE', colour: 0xf2c94c },
];

export class StatusBar {
  constructor(scene, x, y, { mirror = false, accent = 0x6b6be8 } = {}) {
    this.scene = scene;
    this.mirror = mirror;
    this.accent = accent;
    this.container = scene.add.container(x, y);
    this.container.setDepth(DEPTH.HUD + 3);

    this.tags = {};
    for (const def of TAGS) {
      const label = scene.add
        .text(0, 0, def.text, {
          fontFamily: FONTS.mono,
          fontSize: '9px',
          color: `#${def.colour.toString(16).padStart(6, '0')}`,
          letterSpacing: 0.8,
        })
        .setOrigin(mirror ? 1 : 0, 0.5)
        .setVisible(false);
      const underline = scene.add
        .rectangle(0, 7, 30, 2, def.colour, 1)
        .setOrigin(mirror ? 1 : 0, 0.5)
        .setVisible(false);
      this.container.add(label);
      this.container.add(underline);
      this.tags[def.key] = { label, underline, colour: def.colour, width: 0 };
    }

    // Dash meter: a small pip row that refills with the dash cooldown.
    this.dashLabel = scene.add
      .text(0, 18, 'DASH', {
        fontFamily: FONTS.mono,
        fontSize: '8px',
        color: '#7C9694',
        letterSpacing: 0.6,
      })
      .setOrigin(mirror ? 1 : 0, 0.5);
    this.container.add(this.dashLabel);
    this.dashBg = scene.add
      .rectangle(mirror ? -24 : 24, 18, 34, 3, 0x10181b, 0.9)
      .setOrigin(mirror ? 1 : 0, 0.5);
    this.dashBar = scene.add
      .rectangle(mirror ? -24 : 24, 18, 34, 3, accent, 1)
      .setOrigin(mirror ? 1 : 0, 0.5);
    this.container.add(this.dashBg);
    this.container.add(this.dashBar);

    this._layoutKey = '';
  }

  /** Re-flow the tags left to right (mirrored for P2). */
  _layout(active) {
    const key = active.join(',');
    if (key === this._layoutKey) return;
    this._layoutKey = key;
    let cursor = 0;
    for (const def of TAGS) {
      const tag = this.tags[def.key];
      const visible = active.includes(def.key);
      tag.label.setVisible(visible);
      tag.underline.setVisible(visible);
      if (!visible) continue;
      const w = tag.label.width;
      const x = this.mirror ? -cursor : cursor;
      tag.label.setX(x);
      // Underline spans the text width.
      tag.underline.setPosition(x, 7);
      tag.underline.width = Math.max(12, w);
      tag.width = Math.max(12, w);
      cursor += w + 8;
    }
  }

  /**
   * @param {object} fighter
   * @param {object|null} status StatusManager (read-only)
   */
  update(fighter, status) {
    if (!fighter) return;
    const active = [];
    if (status) {
      for (const def of TAGS) {
        const remaining = status.remaining(fighter, def.key);
        if (remaining <= 0) continue;
        active.push(def.key);
        const fraction = status.fraction(fighter, def.key);
        const tag = this.tags[def.key];
        tag.underline.width = Math.max(1, tag.width * clamp(fraction, 0, 1));
        // The underline always drains from the outside edge inward.
        tag.underline.x = this.mirror
          ? -this._xOf(def.key)
          : this._xOf(def.key);
        const pulse = remaining < 500 ? 0.55 + 0.45 * Math.sin(remaining * 0.03) : 1;
        tag.label.setAlpha(pulse);
      }
    }
    this._layout(active);

    // Dash meter.
    const total = STATUS_CONFIG.overdrive.dashCooldownSteps;
    const cd = Math.max(0, fighter.dashCooldownSteps ?? 0);
    const ratio = fighter.dashActive ? 1 : clamp(1 - cd / Math.max(1, total * 2.9), 0, 1);
    this.dashBar.width = 34 * ratio;
    const overdrive = fighter.overdriveActive === true;
    this.dashBar.setFillStyle(overdrive ? 0xf2c94c : ratio >= 1 ? this.accent : 0x3f5a58, 1);
    this.dashLabel.setColor(overdrive ? '#F2C94C' : '#7C9694');
  }

  _xOf(key) {
    let cursor = 0;
    for (const def of TAGS) {
      if (def.key === key) return this.tags[key].label.x;
      const tag = this.tags[def.key];
      if (tag.label.visible) cursor += tag.label.width + 8;
    }
    return cursor;
  }

  destroy() {
    this.container.destroy(true);
    this.container = null;
    this.scene = null;
  }
}
