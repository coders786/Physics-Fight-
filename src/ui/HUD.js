import { DEPTH, FONTS, PALETTE, PLAYER_ACCENTS, WORLD, SCENE_KEYS } from '../config/theme.js';
import { matchState } from '../config/matchConfig.js';
import { clamp } from '../utils/MathUtils.js';
import { WeaponDisplay } from './WeaponDisplay.js';
import { StatusBar } from './StatusBar.js';
import { Scoreboard } from './Scoreboard.js';

/**
 * HUD — symmetrical industrial slate plates.
 *
 * Layout (1280x720 reference):
 *   P1 plate  x:20..364   y:16..80   accent #6B6BE8  (drains toward the portrait)
 *   P2 plate  x:916..1260 y:16..80   accent #EE6B5B  (exact horizontal mirror)
 *   Scoreboard x:506..774 y:14..66   angled bottom corners
 *   Mute / Pause 22x22 buttons tucked at y=86
 *
 * Everything here is presentation. HP values are owned by CombatManager; the
 * HUD smoothly interpolates toward the real value so big hits read as a loss.
 */
export class HUD {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { audio, input }
    this.container = scene.add.container(0, 0);
    this.container.setDepth(DEPTH.HUD);
    this.portraits = {};
    this.bars = {};
    this.displays = {};
    this._hpShown = { 1: 100, 2: 100 };
    this._plateFlash = { 1: 0, 2: 0 };
    this.muted = deps.audio?.muted ?? false;
    this.scoreboard = null;
    this._pauseOverlay = null;
    this.paused = false;
  }

  init() {
    this._buildPlate(1);
    this._buildPlate(2);
    this.scoreboard = new Scoreboard(this.scene, WORLD.WIDTH / 2, 40).init();
    this.container.add(this.scoreboard.container);
    this._buildUtilityButtons();
    this.setScore(matchState.score);
    return this;
  }

  _buildPlate(playerId) {
    const scene = this.scene;
    const accent = PLAYER_ACCENTS[playerId];
    const isP1 = playerId === 1;
    const x = isP1 ? 20 : 1260 - 344;
    const y = 16;
    const w = 344;
    const h = 64;

    const plate = scene.add.graphics();
    this._drawPlate(plate, x, y, w, h, accent, isP1);
    this.container.add(plate);

    // Portrait slot (52px) at the inner edge.
    const portraitX = isP1 ? x + 40 : x + w - 40;
    const portraitFrame = scene.add
      .rectangle(portraitX, y + h / 2, 52, 52, PALETTE.INK, 0.85)
      .setStrokeStyle(2, accent.color, 0.9);
    this.container.add(portraitFrame);

    const portrait = scene.add.image(portraitX, y + h / 2, `fighter_p${playerId}_idle`);
    if (isP1) portrait.setFlipX(false);
    portrait.setDisplaySize(46, 46);
    this.container.add(portrait);
    this.portraits[playerId] = portrait;

    // Player label.
    const label = scene.add.text(isP1 ? x + 78 : x + w - 78, y + 13, `P${playerId}`, {
      fontFamily: FONTS.display,
      fontSize: '17px',
      fontStyle: '800',
      color: accent.hex,
      letterSpacing: 2.4,
    });
    label.setOrigin(isP1 ? 0 : 1, 0.5);
    this.container.add(label);

    // HP bar.
    const barX = isP1 ? x + 78 : x + w - 78;
    const barW = 236;
    const barY = y + 35;
    const barBg = scene.add.rectangle(barX, barY, barW, 14, 0x0b1012, 0.92).setOrigin(isP1 ? 0 : 1, 0.5);
    barBg.setStrokeStyle(1, PALETTE.SLATE_EDGE, 1);
    this.container.add(barBg);

    const bar = scene.add.rectangle(barX, barY, barW - 4, 10, accent.color, 1).setOrigin(isP1 ? 0 : 1, 0.5);
    this.container.add(bar);

    // Damage "lag" bar behind the live one (drains slowly).
    const barLag = scene.add
      .rectangle(barX, barY, barW - 4, 10, 0xffd9a0, 0.55)
      .setOrigin(isP1 ? 0 : 1, 0.5);
    this.container.add(barLag);
    this.container.bringToTop(bar);

    // HP numeric readout.
    const hpText = scene.add.text(isP1 ? x + 78 : x + w - 78, y + 54, '100', {
      fontFamily: FONTS.mono,
      fontSize: '12px',
      color: '#CDE0DE',
    });
    hpText.setOrigin(isP1 ? 0 : 1, 0.5);
    this.container.add(hpText);

    this.bars[playerId] = {
      bar,
      barLag,
      hpText,
      barX,
      barW: barW - 4,
      isP1,
      lagValue: 100,
    };

    // Weapon display sits just beneath the plate.
    const display = new WeaponDisplay(scene, isP1 ? x : x + w, y + h + 22, {
      mirror: !isP1,
      accent: accent.color,
    });
    this.displays[playerId] = display;
    // Status tags + dash meter sit directly under the weapon plate (spec 3.10).
    this.statusBars = this.statusBars ?? {};
    this.statusBars[playerId] = new StatusBar(scene, isP1 ? x : x + w, y + h + 44, {
      mirror: !isP1,
      accent: isP1 ? PALETTE.P1 : PALETTE.P2,
    });
    this.container.add(display.container);
  }

  _drawPlate(g, x, y, w, h, accent, isP1) {
    const chamfer = 7;
    // Slate body with a subtle vertical gradient read.
    g.fillStyle(PALETTE.SLATE, 0.92);
    g.beginPath();
    g.moveTo(x + chamfer, y);
    g.lineTo(x + w, y);
    g.lineTo(x + w, y + h - chamfer);
    g.lineTo(x + w - chamfer, y + h);
    g.lineTo(x, y + h);
    g.lineTo(x, y + chamfer);
    g.closePath();
    g.fillPath();

    // Accent cap.
    g.fillStyle(accent.color, 1);
    if (isP1) g.fillRect(x, y, w, 3);
    else g.fillRect(x, y, w, 3);

    // Inner bevel highlight.
    g.lineStyle(1, 0xffffff, 0.06);
    g.beginPath();
    g.moveTo(x + chamfer, y + 1);
    g.lineTo(x + w - 1, y + 1);
    g.strokePath();

    // Frame.
    g.lineStyle(1.5, PALETTE.SLATE_EDGE, 1);
    g.beginPath();
    g.moveTo(x + chamfer, y);
    g.lineTo(x + w, y);
    g.lineTo(x + w, y + h - chamfer);
    g.lineTo(x + w - chamfer, y + h);
    g.lineTo(x, y + h);
    g.lineTo(x, y + chamfer);
    g.closePath();
    g.strokePath();
  }

  _buildUtilityButtons() {
    const scene = this.scene;
    const makeButton = (x, y, iconKey, onClick, tooltip) => {
      const bg = scene.add.rectangle(x, y, 22, 22, PALETTE.SLATE, 0.9).setStrokeStyle(1, PALETTE.SLATE_EDGE, 1);
      const icon = scene.add.image(x, y, iconKey);
      icon.setDisplaySize(14, 14);
      bg.setInteractive({ useHandCursor: true });
      bg.on('pointerover', () => {
        bg.setFillStyle(PALETTE.SLATE_EDGE_LIGHT, 1);
        this.$.audio?.play('hover');
      });
      bg.on('pointerout', () => bg.setFillStyle(PALETTE.SLATE, 0.9));
      bg.on('pointerdown', (pointer, lx, ly, event) => {
        event?.stopPropagation?.();
        this.$.audio?.play('click');
        onClick();
      });
      if (tooltip) {
        scene.add.text(x + 14, y - 12, tooltip, { fontFamily: FONTS.display, fontSize: '10px', color: '#7C9094' });
      }
      this.container.add(bg);
      this.container.add(icon);
      return { bg, icon };
    };

    this.muteButton = makeButton(1180, 92, 'icon_sound', () => this.toggleMute(), 'MUTE');
    this.pauseButton = makeButton(1210, 92, 'icon_pause', () => this.togglePause(), 'PAUSE');
  }

  toggleMute() {
    const muted = this.$.audio.toggleMuted();
    this.muted = muted;
    this.muteButton.icon.setTexture(muted ? 'icon_mute' : 'icon_sound');
    return muted;
  }

  togglePause() {
    if (this.paused) this.resume();
    else this.pause();
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.$.onPauseChange?.(true);
    const scene = this.scene;
    const overlay = scene.add.container(WORLD.WIDTH / 2, WORLD.HEIGHT / 2);
    overlay.setDepth(DEPTH.TRANSITION - 1);
    const veil = scene.add.rectangle(0, 0, WORLD.WIDTH, WORLD.HEIGHT, 0x0b1012, 0.82);
    const title = scene.add
      .text(0, -20, 'PAUSED', {
        fontFamily: FONTS.display,
        fontSize: '76px',
        fontStyle: '800',
        color: '#E8F1F1',
        letterSpacing: 8,
      })
      .setOrigin(0.5);
    const hint = scene.add
      .text(0, 44, 'PRESS P TO RESUME', {
        fontFamily: FONTS.display,
        fontSize: '18px',
        fontStyle: '600',
        color: '#8FA6A8',
        letterSpacing: 3,
      })
      .setOrigin(0.5);
    overlay.add([veil, title, hint]);
    this._pauseOverlay = overlay;
    this.pauseButton.icon.setAlpha(1);
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    this._pauseOverlay?.destroy(true);
    this._pauseOverlay = null;
    this.$.onPauseChange?.(false);
  }

  /* ------------------------------------------------------------------ */

  setRound(roundNumber, arenaDef) {
    this.scoreboard?.setRound(roundNumber);
    this.arenaName = arenaDef?.name ?? '';
  }

  setArena(arenaDef) {
    this.scoreboard?.setArena(arenaDef);
  }

  setScore(score) {
    this.scoreboard?.setScore(score, matchState.winScore);
  }

  setWeapon(def) {
    this.displays[1]?.setWeapon(def);
    this.displays[2]?.setWeapon(def);
  }

  /** Give each player's plate its own weapon (spec 3.8 allows different draws). */
  setWeaponPair(pair, defs = null) {
    for (const id of [1, 2]) {
      const def = defs?.[pair?.[id]] ?? null;
      if (def) this.displays[id]?.setWeapon(def);
    }
  }

  /** Called every rendered frame from ArenaScene. */
  update(dt, fighters) {
    for (const fighter of fighters) {
      const playerId = fighter.playerId;
      const state = this.bars[playerId];
      if (!state) continue;
      const target = clamp(fighter.hp / fighter.maxHp, 0, 1);
      const shown = this._hpShown[playerId];
      // The live fill snaps (so damage reads instantly), the lag bar drains.
      const next = target < shown ? target : shown + (target - shown) * Math.min(1, dt * 0.01);
      this._hpShown[playerId] = clamp(next, 0, 1);

      state.bar.width = state.barW * target;
      state.lagValue += (target - state.lagValue) * Math.min(1, dt * 0.004);
      state.barLag.width = state.barW * clamp(state.lagValue, 0, 1);

      const hp = Math.ceil(fighter.hp);
      state.hpText.setText(String(hp));
      state.hpText.setColor(hp <= 30 ? '#F49D92' : '#CDE0DE');

      // Portrait state: X eyes when eliminated, hurt shake when low.
      const desiredTex = fighter.eliminated ? 'ko' : fighter.hitStunMs > 0 ? 'hurt' : 'idle';
      const portrait = this.portraits[playerId];
      const key = `fighter_p${playerId}_${desiredTex}`;
      if (portrait.texture.key !== key && this.scene.textures.exists(key)) {
        portrait.setTexture(key);
      }

      // Weapon HUD readout.
      const wState = fighter.weaponState;
      this.displays[playerId]?.update(wState, dt);
      this.statusBars?.[playerId]?.update(fighter, this.$.status ?? null);

      if (this._plateFlash[playerId] > 0) this._plateFlash[playerId] -= dt;
    }
  }

  onPauseChange(fn) {
    this.$.onPauseChange = fn;
  }

  destroy() {
    this.container.destroy(true);
    this.container = null;
    this.scoreboard?.destroy();
    this.scoreboard = null;
    this._pauseOverlay?.destroy(true);
    this._pauseOverlay = null;
    for (const d of Object.values(this.displays)) d?.destroy();
    this.displays = {};
    for (const b of Object.values(this.statusBars ?? {})) b?.destroy();
    this.statusBars = {};
    this.scene = null;
  }
}

export { SCENE_KEYS };
