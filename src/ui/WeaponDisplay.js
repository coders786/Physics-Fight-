import { DEPTH, FONTS, PALETTE } from '../config/theme.js';
import { clamp } from '../utils/MathUtils.js';
import { getWeapon } from '../weapons/WeaponDefinitions.js';

/**
 * WEAPON DISPLAY (spec 3.10).
 *
 * One plate per player showing the silhouette, the name, and exactly ONE
 * activity indicator whose type comes from the weapon:
 *
 *   ammo      -> magazine pips that empty, then a reload sweep
 *   cooldown  -> a sweep that fills as the weapon becomes ready
 *   charge    -> a charge bar that fills while the trigger is held
 *   fuel      -> a fuel bar that drains while the flame is on
 *
 * Rendered as a Container so it mirrors cleanly for P2.
 */
export class WeaponDisplay {
  constructor(scene, x, y, { mirror = false, accent = PALETTE.P1 } = {}) {
    this.scene = scene;
    this.mirror = mirror;
    this.accent = accent;
    this.container = scene.add.container(x, y);
    this.container.setDepth(DEPTH.HUD + 2);

    const w = 300;
    const h = 32;
    this.W = w;

    /**
     * Layout is authored in the plate's own space: 0 is the INNER edge (the
     * side nearest the HP plate) and `w` is the OUTER edge. P1's plate grows
     * rightward from the screen edge, P2's grows leftward — which the `mirror`
     * flags below invert individually.
     *
     * Both bugs this fixes were visible on screen: the un-mirrored plate was
     * positioned at -w/2 and therefore ran off the left edge of the canvas,
     * and the name was drawn on top of the weapon silhouette.
     */
    this.plate = scene.add.rectangle(w / 2, 0, w, h, PALETTE.INK, 0.55).setOrigin(0.5);
    this.plate.setStrokeStyle(1, PALETTE.SLATE_EDGE, 0.9);
    this.container.add(this.plate);

    // Weapon silhouette, 26 px from the inner edge.
    this.icon = scene.add.image(mirror ? w - 26 : 26, 0, 'weapon_handgun');
    this.icon.setDisplaySize(44, 22);
    this.icon.setAlpha(0.92);
    this.container.add(this.icon);

    // Name, 58 px from the inner edge so it clears the silhouette entirely.
    this.name = scene.add
      .text(mirror ? w - 58 : 58, -6, 'HANDGUN', {
        fontFamily: FONTS.display,
        fontSize: '14px',
        fontStyle: '700',
        color: '#E8F1F1',
        letterSpacing: 1.1,
      })
      .setOrigin(mirror ? 1 : 0, 0.5);
    this.container.add(this.name);

    // Activity indicator track.
    const barX = mirror ? w - 58 : 58;
    this.barX = barX;
    this.barOriginX = mirror ? 1 : 0;
    this.barWidth = 172;
    this.barBg = scene.add
      .rectangle(barX, 8, this.barWidth, 4, 0x10181b, 0.9)
      .setOrigin(this.barOriginX, 0.5);
    this.bar = scene.add
      .rectangle(barX, 8, this.barWidth, 4, accent, 1)
      .setOrigin(this.barOriginX, 0.5);
    this.container.add(this.barBg);
    this.container.add(this.bar);

    // Right-hand readout text (ammo count, %, COOL, FUEL).
    this.readout = scene.add
      .text(mirror ? -6 : w + 4, 0, '', {
        fontFamily: FONTS.mono,
        fontSize: '11px',
        color: '#BFD8D6',
      })
      .setOrigin(mirror ? 1 : 0, 0.5);
    this.container.add(this.readout);

    // "RELOAD" flag drawn above the bar.
    this.flag = scene.add
      .text(mirror ? w - 58 : 58, 16, '', {
        fontFamily: FONTS.mono,
        fontSize: '9px',
        color: '#E8B64A',
        letterSpacing: 1,
      })
      .setOrigin(mirror ? 1 : 0, 0.5)
      .setAlpha(0);
    this.container.add(this.flag);

    this._def = null;
    this._lastAmmo = -1;
    this._flashTimer = 0;
    this._pips = [];
  }

  /** Build N magazine pips for a finite-ammo weapon. */
  _buildPips(count) {
    for (const pip of this._pips) pip.destroy();
    this._pips = [];
    if (!count || count > 40) return;
    const gap = 2;
    const pipW = Math.max(1.5, (this.barWidth - gap * (count - 1)) / count);
    for (let i = 0; i < count; i++) {
      const x = this.mirror
        ? this.barX - i * (pipW + gap)
        : this.barX + i * (pipW + gap);
      const pip = this.scene.add
        .rectangle(x, 8, pipW, 4, this.accent, 1)
        .setOrigin(this.mirror ? 1 : 0, 0.5);
      pip.setVisible(false);
      this.container.add(pip);
      this._pips.push(pip);
    }
  }

  setWeapon(def) {
    this._def = def;
    if (!def) return;
    const map = {
      handgun: 'weapon_handgun',
      smg: 'weapon_smg',
      sniper: 'weapon_sniper',
      laser: 'weapon_laser',
      staff: 'weapon_staff',
      flamethrower: 'weapon_flame',
      rocket: 'weapon_rocket',
      piano: 'weapon_piano',
      boulder: 'weapon_boulder',
      plasma: 'weapon_plasma',
      cage: 'weapon_cage',
      jetArrow: 'weapon_jet',
    };
    const tex = map[def.id] ?? 'weapon_handgun';
    if (this.scene.textures.exists(tex)) this.icon.setTexture(tex);
    this.name.setText(def.name ?? def.id.toUpperCase());
    this.readout.setText('');
    this.flag.setText(def.activity === 'ammo' ? '' : def.activity === 'cooldown' ? 'COOL' : '');
    this.bar.width = 0;
    this.barBg.setVisible(true);
    this._lastAmmo = -1;
    this.bar.setFillStyle(this.accent, 1);
    if (def.activity === 'ammo') this._buildPips(def.ammo ?? 0);
    else this._buildPips(0);
  }

  /** Update from the live weapon state object owned by WeaponManager. */
  update(state, dt = 16) {
    if (!state || !this._def) return;
    const def = state.def ?? getWeapon(state.weaponId);
    const activity = def.activity ?? 'ammo';

    if (activity === 'ammo') return this._updateAmmo(state, def, dt);
    if (activity === 'charge') return this._updateCharge(state, def);
    if (activity === 'fuel') return this._updateFuel(state, def);
    return this._updateCooldown(state, def);
  }

  _updateAmmo(state, def, dt) {
    const total = def.ammo ?? 1;
    const reloading = state.reloadTimerMs > 0;
    for (let i = 0; i < this._pips.length; i++) {
      const filled = i < state.ammo;
      this._pips[i].setVisible(true);
      this._pips[i].setFillStyle(filled ? (state.ammo <= total * 0.34 ? PALETTE.RED : this.accent) : 0x1d282b, filled ? 1 : 1);
    }
    this.bar.setVisible(false);
    this.barBg.setVisible(false);
    if (reloading) {
      const t = 1 - clamp(state.reloadTimerMs / Math.max(1, def.reloadMs), 0, 1);
      this.flag.setText('RELOAD').setAlpha(0.55 + 0.45 * Math.sin(t * Math.PI * 8));
      this.readout.setText(`${Math.round(t * 100)}%`);
    } else {
      this.flag.setText('').setAlpha(0);
      this.readout.setText(`${state.ammo}/${total}`);
    }
    if (state.ammo !== this._lastAmmo) {
      this._lastAmmo = state.ammo;
      this._flashTimer = 90;
    }
    this.readout.setAlpha(this._flashTimer > 0 ? 1 : 0.82);
    this._flashTimer = Math.max(0, this._flashTimer - dt);
  }

  _updateCooldown(state, def) {
    this.bar.setVisible(true);
    this.barBg.setVisible(true);
    const ready = clamp(1 - state.cooldownMs / Math.max(1, def.cooldownMs), 0, 1);
    this.bar.width = this.barWidth * ready;
    this.bar.setFillStyle(ready >= 1 ? this.accent : PALETTE.AMBER, 1);
    this.flag.setText(ready >= 1 ? '' : 'COOL').setAlpha(ready >= 1 ? 0 : 0.9);
    this.readout.setText(ready >= 1 ? 'READY' : `${Math.round(ready * 100)}%`);
    this.readout.setColor(ready >= 1 ? '#CDE0DE' : '#E8B64A');
  }

  _updateCharge(state, def) {
    this.bar.setVisible(true);
    this.barBg.setVisible(true);
    const charging = !!state.charging;
    const t = charging ? clamp(state.chargeMs / Math.max(1, def.chargeMs), 0, 1) : 0;
    this.bar.width = this.barWidth * t;
    this.bar.setFillStyle(t >= 1 ? 0xffffff : 0x63e6f2, 1);
    this.flag.setText(charging ? 'CHARGING' : '').setAlpha(charging ? 1 : 0);
    this.readout.setText(state.cooldownMs > 0 ? `${Math.ceil(state.cooldownMs / 100) / 10}s` : charging ? `${Math.round(t * 100)}%` : 'READY');
    this.readout.setColor(charging ? '#9FE8F5' : '#CDE0DE');
  }

  _updateFuel(state, def) {
    this.bar.setVisible(true);
    this.barBg.setVisible(true);
    const ratio = clamp((state.fuelMs ?? 0) / Math.max(1, def.fuelMs ?? 1), 0, 1);
    this.bar.width = this.barWidth * ratio;
    const hot = ratio < 0.25;
    this.bar.setFillStyle(hot ? PALETTE.RED : 0xf2a23c, 1);
    this.flag.setText(state.coneActive ? 'BURN' : '').setAlpha(state.coneActive ? 1 : 0);
    this.readout.setText(`${Math.round(ratio * 100)}%`);
    this.readout.setColor(hot ? '#F49D92' : '#CDE0DE');
  }

  destroy() {
    this.container.destroy(true);
    this.container = null;
    this.scene = null;
  }
}
