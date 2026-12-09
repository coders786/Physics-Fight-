import { DEPTH, FONTS, PALETTE, PLAYER_ACCENTS } from '../config/theme.js';
import { getWinScore, cycleWinScore, MATCH_CONFIG } from '../config/matchConfig.js';

/**
 * MAIN MENU — industrial title emblem, PLAY / CONTROLS, match-length strip.
 *
 * Composition is owned by MenuScene, which passes in the live fighter sprites
 * that idle on the deck. This class only builds the static UI and raises
 * events for the scene to handle.
 */
export class MainMenu {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { audio, input }
    this.container = scene.add.container(0, 0);
    this.container.setDepth(DEPTH.HUD - 4);
    this.buttons = {};
    this._winScore = getWinScore();
    this.onPlay = null;
    this.onControls = null;
    this.onWinScoreChange = null;
  }

  init() {
    this._buildTitle();
    this._buildButtons();
    this._buildMatchLength();
    this._buildFooter();
    return this;
  }

  _buildTitle() {
    const scene = this.scene;
    const cx = 640;
    const titleY = 176;

    // Title block backing plate — keeps text legible over the skyline.
    const backing = scene.add.graphics();
    backing.fillStyle(PALETTE.SLATE_DEEP, 0.28);
    backing.fillRect(0, 84, 1280, 172);
    backing.fillStyle(PALETTE.SLATE_DEEP, 0.0);
    this.container.add(backing);

    // Thin brass rules above/below the title.
    const ruleTop = scene.add.rectangle(cx, 118, 520, 2, PALETTE.BRASS, 0.35);
    const ruleBot = scene.add.rectangle(cx, 236, 520, 2, PALETTE.BRASS, 0.18);
    this.container.add(ruleTop);
    this.container.add(ruleBot);

    // Main wordmark (dark-teal directional extrusion shadow, then white face).
    const shadow = scene.add
      .text(cx + 4, titleY + 5, 'PHYSICS FIGHT', {
        fontFamily: FONTS.display,
        fontSize: '112px',
        fontStyle: '800',
        color: '#1F5D59',
        letterSpacing: 6,
      })
      .setOrigin(0.5);
    this.container.add(shadow);

    const title = scene.add
      .text(cx, titleY, 'PHYSICS FIGHT', {
        fontFamily: FONTS.display,
        fontSize: '112px',
        fontStyle: '800',
        color: '#F4FBFA',
        letterSpacing: 6,
      })
      .setOrigin(0.5);
    title.setShadow(0, 0, 'rgba(20,80,76,0.5)', 12, true, true);
    this.container.add(title);

    // Tagline.
    const tagline = scene.add
      .text(cx, 250, 'HIT HARD.  THINK FAST.  WATCH EVERYTHING FALL.', {
        fontFamily: FONTS.display,
        fontSize: '20px',
        fontStyle: '600',
        color: '#CFE7E4',
        letterSpacing: 5,
      })
      .setOrigin(0.5);
    tagline.setAlpha(0.9);
    this.container.add(tagline);

    // Gentle title breathing.
    scene.tweens.add({
      targets: [title, shadow],
      y: '+=3',
      duration: 2600,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });
  }

  _buildButtons() {
    const scene = this.scene;
    const cx = 640;

    this.buttons.play = this._makeButton(cx, 330, 240, 54, 'PLAY', PALETTE.P1, () => {
      this.$.audio?.play('click');
      this.onPlay?.();
    }, true);

    this.buttons.controls = this._makeButton(cx, 398, 240, 46, 'CONTROLS', PALETTE.SLATE_EDGE_LIGHT, () => {
      this.$.audio?.play('click');
      this.onControls?.();
    }, false);

    // Match-length strip.
    const stripY = 462;
    const stripBg = scene.add.rectangle(cx, stripY, 240, 34, PALETTE.INK, 0.6).setStrokeStyle(1, PALETTE.SLATE_EDGE, 1);
    this.container.add(stripBg);

    const label = scene.add
      .text(cx - 96, stripY, 'FIRST TO', {
        fontFamily: FONTS.display,
        fontSize: '15px',
        fontStyle: '700',
        color: '#9FB4B7',
        letterSpacing: 2.4,
      })
      .setOrigin(0, 0.5);
    this.container.add(label);

    this._winButtons = [];
    const values = MATCH_CONFIG.WIN_SCORES;
    values.forEach((value, i) => {
      const bx = cx - 14 + i * 42;
      const box = scene.add
        .rectangle(bx, stripY, 36, 26, value === this._winScore ? PALETTE.P1 : PALETTE.SLATE_PANEL, value === this._winScore ? 0.95 : 0.6)
        .setStrokeStyle(1, value === this._winScore ? PALETTE.P1_LIGHT : PALETTE.SLATE_EDGE, 1)
        .setInteractive({ useHandCursor: true });
      const text = scene.add
        .text(bx, stripY, String(value), {
          fontFamily: FONTS.display,
          fontSize: '19px',
          fontStyle: '800',
          color: value === this._winScore ? '#FFFFFF' : '#9FB4B7',
        })
        .setOrigin(0.5);
      box.on('pointerover', () => this.$.audio?.play('hover'));
      box.on('pointerdown', (pointer, x, y, event) => {
        event?.stopPropagation?.();
        this.$.audio?.play('click');
        this.setWinScore(value);
      });
      this.container.add(box);
      this.container.add(text);
      this._winButtons.push({ value, box, text });
    });
    void this.onWinScoreChange;
  }

  /** Chunk 1: match-length UI is part of _buildButtons(); hook kept for tests. */
  _buildMatchLength() {}

  _buildFooter() {
    const scene = this.scene;
    // Controls reminder.
    const hint = scene.add
      .text(40, 700, 'P1  W A S D  ·  F FIRE  ·  Q DASH        P2  ARROWS  ·  ENTER FIRE  ·  SHIFT DASH', {
        fontFamily: FONTS.display,
        fontSize: '14px',
        fontStyle: '600',
        color: '#BFD8D6',
        letterSpacing: 1.6,
      })
      .setOrigin(0, 1);
    hint.setAlpha(0.5);
    this.container.add(hint);

    // Version tag.
    const version = scene.add
      .text(1240, 700, 'v1.0  ·  PHASER 4.2.1', {
        fontFamily: FONTS.mono,
        fontSize: '11px',
        color: '#8FA6A8',
      })
      .setOrigin(1, 1);
    version.setAlpha(0.4);
    this.container.add(version);
  }

  _makeButton(x, y, w, h, label, accent, onClick, primary) {
    const scene = this.scene;
    const bg = scene.add.rectangle(x, y, w, h, PALETTE.SLATE_PANEL, 0.92);
    bg.setStrokeStyle(1.5, primary ? accent : PALETTE.SLATE_EDGE, 1);
    bg.setInteractive({ useHandCursor: true });

    // Top inner highlight.
    const highlight = scene.add.rectangle(x, y - h / 2 + 2, w - 4, 2, 0xffffff, primary ? 0.16 : 0.08);

    const text = scene.add
      .text(x, y - 1, label, {
        fontFamily: FONTS.display,
        fontSize: primary ? '30px' : '23px',
        fontStyle: '800',
        color: primary ? '#FFFFFF' : '#D7E6E4',
        letterSpacing: primary ? 8 : 5,
      })
      .setOrigin(0.5);

    // Accent rail on the left of the primary button.
    let rail = null;
    if (primary) {
      rail = scene.add.rectangle(x - w / 2 + 3, y, 4, h - 8, accent, 1);
      this.container.add(rail);
    }

    this.container.add(bg);
    this.container.add(highlight);
    this.container.add(text);

    const setPressed = (pressed) => {
      bg.y += pressed ? 1 : -1;
      text.y += pressed ? 1 : -1;
      highlight.y += pressed ? 1 : -1;
    };

    bg.on('pointerover', () => {
      bg.setFillStyle(PALETTE.SLATE_EDGE, 0.96);
      bg.setStrokeStyle(1.5, PALETTE.P1_LIGHT, 1);
      text.setColor('#FFFFFF');
      this.$.audio?.play('hover');
      scene.tweens.add({ targets: rail ?? text, alpha: 1, duration: 80 });
    });
    bg.on('pointerout', () => {
      bg.setFillStyle(PALETTE.SLATE_PANEL, 0.92);
      bg.setStrokeStyle(1.5, primary ? accent : PALETTE.SLATE_EDGE, 1);
      text.setColor(primary ? '#FFFFFF' : '#D7E6E4');
    });
    bg.on('pointerdown', () => {
      setPressed(true);
    });
    bg.on('pointerup', () => {
      setPressed(false);
      onClick();
    });

    // Keyboard shortcut affordance for accessibility.
    this.scene.input?.keyboard?.addCapture?.('Enter');

    return { bg, text, highlight, rail };
  }

  setWinScore(value) {
    this._winScore = value;
    for (const { value: v, box, text } of this._winButtons) {
      const active = v === value;
      box.setFillStyle(active ? PALETTE.P1 : PALETTE.SLATE_PANEL, active ? 0.95 : 0.6);
      box.setStrokeStyle(1, active ? PALETTE.P1_LIGHT : PALETTE.SLATE_EDGE, 1);
      text.setColor(active ? '#FFFFFF' : '#9FB4B7');
    }
    this.onWinScoreChange?.(value);
    return value;
  }

  cycleMatch(value) {
    return cycleWinScore(value);
  }

  destroy() {
    this.container.destroy(true);
    this.container = null;
    this.scene = null;
  }
}

export { PLAYER_ACCENTS };
