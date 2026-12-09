import { DEPTH, FONTS, PALETTE } from '../config/theme.js';
import { clamp } from '../utils/MathUtils.js';

/**
 * WEAPON DISPLAY — compact silhouette + name + ammo/cooldown inside the HUD.
 * Rendered as a Container so it mirrors cleanly for P2.
 */
export class WeaponDisplay {
  constructor(scene, x, y, { mirror = false, accent = PALETTE.P1 } = {}) {
    this.scene = scene;
    this.mirror = mirror;
    this.accent = accent;
    this.container = scene.add.container(x, y);
    this.container.setDepth(DEPTH.HUD + 2);

    const w = 156;
    const h = 30;

    // Plate.
    this.plate = scene.add.rectangle(mirror ? w / 2 : -w / 2, 0, w, h, PALETTE.INK, 0.55).setOrigin(0.5);
    this.plate.setStrokeStyle(1, PALETTE.SLATE_EDGE, 0.9);
    this.container.add(this.plate);

    // Weapon silhouette.
    this.icon = scene.add.image(mirror ? w - 20 : 20, 0, 'weapon_handgun');
    this.icon.setDisplaySize(46, 22);
    this.icon.setAlpha(0.92);
    this.container.add(this.icon);

    // Name.
    this.name = scene.add
      .text(mirror ? w - 42 : 42, -1, 'HANDGUN', {
        fontFamily: FONTS.display,
        fontSize: '15px',
        fontStyle: '700',
        color: '#E8F1F1',
        letterSpacing: 1.2,
      })
      .setOrigin(mirror ? 1 : 0, 0.5);
    this.container.add(this.name);

    // Ammo / reload indicator (thin bar under the name).
    this.ammoBarBg = scene.add.rectangle(mirror ? w - 42 : 42, 9, 92, 3, 0x10181b, 0.9).setOrigin(mirror ? 1 : 0, 0.5);
    this.ammoBar = scene.add.rectangle(mirror ? w - 42 : 42, 9, 92, 3, accent, 1).setOrigin(mirror ? 1 : 0, 0.5);
    this.container.add(this.ammoBarBg);
    this.container.add(this.ammoBar);

    // Ammo text.
    this.ammoText = scene.add
      .text(mirror ? -2 : w + 2, 0, '', {
        fontFamily: FONTS.mono,
        fontSize: '12px',
        color: '#BFD8D6',
      })
      .setOrigin(mirror ? 1 : 0, 0.5);
    this.container.add(this.ammoText);

    this._def = null;
    this._lastAmmo = -1;
    this._flashTimer = 0;
  }

  setWeapon(def) {
    this._def = def;
    if (!def) return;
    const map = {
      handgun: 'weapon_handgun',
      smg: 'weapon_smg',
      rocket_launcher: 'weapon_rocket',
    };
    const tex = map[def.id] ?? 'weapon_handgun';
    if (this.scene.textures.exists(tex)) this.icon.setTexture(tex);
    this.name.setText(def.name ?? def.id.toUpperCase());
    this.ammoBar.width = 92;
    this.ammoBar.setFillStyle(this.accent, 1);
    this.ammoText.setText('');
    this._lastAmmo = -1;
  }

  /** Update from the fighter's live weapon state. */
  update(state, dt = 16) {
    if (!state || !this._def) return;
    const def = state.def;
    const total = def.ammo === Infinity ? 1 : def.ammo;
    const reloading = state.reloadTimerMs > 0;

    if (reloading) {
      const t = 1 - clamp(state.reloadTimerMs / Math.max(1, def.reloadMs), 0, 1);
      this.ammoBar.width = 92 * t;
      this.ammoBar.setFillStyle(PALETTE.AMBER, 1);
      this.ammoText.setText('RELOAD');
      return;
    }

    const ratio = def.ammo === Infinity ? 1 : clamp(state.ammo / total, 0, 1);
    this.ammoBar.width = 92 * ratio;
    this.ammoBar.setFillStyle(ratio < 0.34 ? PALETTE.RED : this.accent, 1);
    this.ammoText.setText(def.ammo === Infinity ? '∞' : `${state.ammo}/${def.ammo}`);

    if (state.ammo !== this._lastAmmo) {
      this._lastAmmo = state.ammo;
      this._flashTimer = 90;
    }
    if (this._flashTimer > 0) {
      this._flashTimer -= dt;
      this.ammoText.setAlpha(1);
    } else {
      this.ammoText.setAlpha(0.82);
    }
  }

  destroy() {
    this.container.destroy(true);
    this.container = null;
    this.scene = null;
  }
}
