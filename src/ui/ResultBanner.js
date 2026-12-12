import { DEPTH, FONTS, PALETTE, PLAYER_ACCENTS } from '../config/theme.js';
import { clamp } from '../utils/MathUtils.js';

/**
 * RESULT BANNER — round intro strip, FIGHT flash, and KO / DRAW / WIN banner.
 *
 * All elements live above the arena but below the shutters (DEPTH.HUD+ levels).
 * The screen-strip intro is deliberately compact and industrial: a slate bar
 * with an accent rule, never a cartoon starburst.
 */
export class ResultBanner {
  constructor(scene, deps) {
    this.scene = scene;
    this.deps = deps ?? {};
    this.container = scene.add.container(640, 300);
    this.container.setDepth(DEPTH.HUD + 6);
    this.container.setVisible(false);
    this._timers = [];
    this._roundStrip = null;
    this._fightFlash = null;
    this._banner = null;
    this._build();
  }

  init() {
    return this;
  }

  _build() {
    const scene = this.scene;

    // Round strip.
    const strip = scene.add.container(0, 0);
    const stripBg = scene.add.rectangle(0, 0, 560, 82, PALETTE.INK, 0.86).setStrokeStyle(1.5, PALETTE.SLATE_EDGE, 1);
    const stripRule = scene.add.rectangle(0, -41, 560, 3, PALETTE.BRASS, 1);
    const roundText = scene.add
      .text(0, -2, 'ROUND 1', {
        fontFamily: FONTS.display,
        fontSize: '54px',
        fontStyle: '800',
        color: '#F2FBFA',
        letterSpacing: 10,
      })
      .setOrigin(0.5);
    const stripSubText = scene.add
      .text(0, 44, 'PREPARE', {
        fontFamily: FONTS.display,
        fontSize: '17px',
        fontStyle: '600',
        color: '#9FB4B7',
        letterSpacing: 5,
      })
      .setOrigin(0.5);
    /**
     * Weapon reveal (spec 3.8): both weapons are named in the intro so neither
     * player can claim they did not know what they were holding. P1 is named on
     * the left, P2 on the right, with the player accent as the rule colour.
     */
    const weaponL = scene.add
      .text(-270, -50, '', {
        fontFamily: FONTS.mono,
        fontSize: '13px',
        color: `#${PALETTE.P1.toString(16).padStart(6, '0')}`,
        letterSpacing: 1.4,
      })
      .setOrigin(0, 0.5);
    const weaponR = scene.add
      .text(270, -50, '', {
        fontFamily: FONTS.mono,
        fontSize: '13px',
        color: `#${PALETTE.P2.toString(16).padStart(6, '0')}`,
        letterSpacing: 1.4,
      })
      .setOrigin(1, 0.5);
    strip.add([stripBg, stripRule, roundText, stripSubText, weaponL, weaponR]);
    strip.setVisible(false);
    this.container.add(strip);
    this._roundStrip = {
      strip, roundText, subText: stripSubText, stripBg, stripRule,
      weaponL, weaponR,
    };
    void stripBg;

    // FIGHT flash.
    const fight = scene.add.container(0, 0);
    // Full-bleed dark strip so the white FIGHT wordmark reads crisply against
    // the teal sky; a translucent box looks like a rendering artifact.
    const fightBg = scene.add
      .rectangle(0, 0, 1280, 128, PALETTE.VOID, 0.82)
      .setStrokeStyle(0);
    const fightRuleTop = scene.add.rectangle(0, -64, 1280, 2, PALETTE.BRASS, 0.55);
    const fightRuleBottom = scene.add.rectangle(0, 64, 1280, 2, PALETTE.BRASS, 0.55);
    const fightText = scene.add
      .text(0, 0, 'FIGHT', {
        fontFamily: FONTS.display,
        fontSize: '104px',
        fontStyle: '800',
        color: '#FFFFFF',
        letterSpacing: 14,
      })
      .setOrigin(0.5);
    fightText.setShadow(0, 6, 'rgba(11,16,18,0.6)', 8, true, true);
    fight.add([fightBg, fightRuleTop, fightRuleBottom, fightText]);
    fight.setVisible(false);
    this.container.add(fight);
    this._fightFlash = { fight, fightText };

    // Result banner.
    const banner = scene.add.container(0, 0);
    const bannerBg = scene.add.rectangle(0, 0, 640, 108, PALETTE.INK, 0.9).setStrokeStyle(2, PALETTE.SLATE_EDGE, 1);
    const accentBar = scene.add.rectangle(0, -54, 640, 4, PALETTE.P1, 1);
    const bannerText = scene.add
      .text(0, -8, 'PLAYER 1 WINS', {
        fontFamily: FONTS.display,
        fontSize: '58px',
        fontStyle: '800',
        color: '#F2FBFA',
        letterSpacing: 6,
      })
      .setOrigin(0.5);
    const subText = scene.add
      .text(0, 34, '', {
        fontFamily: FONTS.display,
        fontSize: '17px',
        fontStyle: '600',
        color: '#9FB4B7',
        letterSpacing: 4,
      })
      .setOrigin(0.5);
    banner.add([bannerBg, accentBar, bannerText, subText]);
    banner.setVisible(false);
    this.container.add(banner);
    this._banner = { banner, bannerText, subText, accentBar, bannerBg };
    void bannerBg;
  }

  _clearTimers() {
    for (const t of this._timers) t.remove?.(false);
    this._timers.length = 0;
    this.scene.tweens.killTweensOf(this.container);
  }

  hide() {
    this._clearTimers();
    this.container.setVisible(false);
    this.container.setAlpha(1);
    this.container.setScale(1);
    this.container.y = 300;
    for (const item of [this._roundStrip.strip, this._fightFlash.fight, this._banner.banner]) {
      item.setVisible(false);
    }
  }

  /** Compact "ROUND X" strip (550ms) → "FIGHT" flash (300ms). */
  /**
   * Name both weapons in the intro strip. `pair` is `{ 1: 'snmg', 2: 'piano' }`.
   * Called by RoundManager right before the banner appears.
   */
  setWeaponReveal(pair = null, defs = null) {
    const strip = this._roundStrip;
    if (!strip) return;
    const label = (id) => (defs?.[id]?.name ?? id ?? '').toString().toUpperCase();
    strip.weaponL?.setText(pair ? `P1  ${label(pair[1])}` : '');
    strip.weaponR?.setText(pair ? `P2  ${label(pair[2])}` : '');
  }

  showRoundIntro(roundNumber, { roundMs = 550, fightMs = 300 } = {}) {
    this._clearTimers();
    this.container.setVisible(true);
    this.container.setAlpha(1);
    this.container.setScale(1);
    this.container.y = 300;

    const { strip, roundText, subText } = this._roundStrip;
    this._banner.banner.setVisible(false);
    this._fightFlash.fight.setVisible(false);
    strip.setVisible(true);
    roundText.setText(`ROUND ${roundNumber}`);
    subText.setText('PREPARE');

    // Slide in + settle.
    strip.setScale(1.04);
    strip.setAlpha(0);
    this.scene.tweens.add({ targets: strip, alpha: 1, scale: 1, duration: 140, ease: 'Cubic.easeOut' });

    this._timers.push(
      this.scene.time.delayedCall(roundMs, () => {
        this.scene.tweens.add({
          targets: strip,
          alpha: 0,
          duration: 90,
          ease: 'Cubic.easeIn',
          onComplete: () => strip.setVisible(false),
        });
      }),
    );
    void fightMs;
  }

  /** Punchy FIGHT flash with a scale pop and quick fade. */
  showFight() {
    const { fight, fightText } = this._fightFlash;
    this._roundStrip.strip.setVisible(false);
    fight.setVisible(true);
    fight.setAlpha(1);
    fightText.setScale(1.28);
    this.scene.tweens.add({
      targets: fightText,
      scale: 1,
      duration: 150,
      ease: 'Back.easeOut',
    });
    this.scene.tweens.add({
      targets: fight,
      alpha: 0,
      delay: 190,
      duration: 180,
      ease: 'Cubic.easeIn',
      onComplete: () => fight.setVisible(false),
    });
  }

  /**
   * Result banner. `result` = { outcome:'win', winnerId, cause, gap } or
   * { outcome:'draw', ... }.
   */
  showResult(result) {
    this._clearTimers();
    this.container.setVisible(true);
    this.container.setAlpha(1);
    const { banner, bannerText, subText, accentBar } = this._banner;
    this._roundStrip.strip.setVisible(false);
    this._fightFlash.fight.setVisible(false);
    banner.setVisible(true);

    let title = 'DRAW';
    let sub = 'NO POINT AWARDED';
    let accent = PALETTE.BRASS;

    if (result?.outcome === 'win') {
      const accentDef = PLAYER_ACCENTS[result.winnerId];
      title = `PLAYER ${result.winnerId} WINS`;
      accent = accentDef.color;
      const closing = result.cause === 'void' ? 'VOID FALL' : 'KNOCKOUT';
      sub = `${closing}  ·  +1 POINT`;
      // Winner accent rules the banner.
      accentBar.setFillStyle(accent, 1);
      bannerText.setColor(accentDef.hex);
    } else {
      accentBar.setFillStyle(PALETTE.BRASS, 1);
      bannerText.setColor('#EAD59A');
      sub = 'SIMULTANEOUS KO  ·  NO POINT';
    }

    bannerText.setText(title);
    subText.setText(sub);

    // Banner motion: slide from below + quick fade in, slight overshoot.
    banner.setAlpha(0);
    banner.y = 18;
    this.scene.tweens.add({
      targets: banner,
      alpha: 1,
      y: 0,
      duration: 220,
      ease: 'Cubic.easeOut',
    });
    bannerText.setScale(0.94);
    this.scene.tweens.add({
      targets: bannerText,
      scale: 1,
      duration: 240,
      ease: 'Back.easeOut',
    });
    void accent;
  }

  destroy() {
    this._clearTimers();
    this.container.destroy(true);
    this.container = null;
    this.scene = null;
  }
}

export { clamp };
