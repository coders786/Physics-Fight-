import Phaser from 'phaser';
import { SCENE_KEYS, PALETTE, WORLD, DEPTH, FONTS, PLAYER_ACCENTS } from '../config/gameConfig.js';
import { matchState, getWinScore, setWinScore } from '../config/matchConfig.js';
import { MainMenu } from '../ui/MainMenu.js';
import { ShutterTransition } from '../ui/ShutterTransition.js';
import { AudioManager } from '../systems/AudioManager.js';

/**
 * MENU SCENE — live industrial skyline, framed wood deck, two idle fighters,
 * PHYSICS FIGHT wordmark, PLAY / CONTROLS and the match-length strip.
 */
export class MenuScene extends Phaser.Scene {
  constructor() {
    super(SCENE_KEYS.MENU);
  }

  create() {
    this.cameras.main.setBackgroundColor(PALETTE.SKY_HEX);
    this._audio = this.registry.get('audio') ?? new AudioManager().init();
    this.registry.set('audio', this._audio);
    this._transitioning = false;

    this._buildBackdrop();
    this._buildFighters();
    this._buildMenu();
    this._buildShutterAndControls();

    // Fade in from black on first entry.
    this._shutter.open(320);
  }

  /* ------------------------------------------------------------------ */

  _buildBackdrop() {
    const scene = this;
    // Sky.
    const sky = this.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT / 2, 'sky');
    sky.setDepth(DEPTH.SKY);

    // Far + near skyline.
    const far = this.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT - 6, 'skyline_far');
    far.setOrigin(0.5, 1);
    far.setDepth(DEPTH.SKYLINE - 1);
    far.setAlpha(0.5);

    const near = this.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT - 10, 'skyline');
    near.setOrigin(0.5, 1);
    near.setDepth(DEPTH.SKYLINE);
    near.setAlpha(0.92);

    // Drifting mist bands.
    const mist = this.add.image(WORLD.WIDTH / 2, 520, 'mist_band');
    mist.setDepth(DEPTH.ATMOSPHERE);
    mist.setAlpha(0.6);
    scene.tweens.add({
      targets: mist,
      x: WORLD.WIDTH / 2 + 40,
      duration: 14000,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });

    // Arena 1 wood deck framed in the lower third.
    const deckY = WORLD.HEIGHT - 158;
    const deckBack = this.add.rectangle(WORLD.WIDTH / 2, deckY + 8, WORLD.WIDTH, 190, 0x1a2429, 0.55);
    deckBack.setDepth(DEPTH.ARENA_BG);

    // Plank tiles.
    for (let i = 0; i < 22; i++) {
      const img = this.add.image(2 + i * 58 + 29, deckY + 58, 'block_wood');
      img.setDepth(DEPTH.ARENA_STRUCT);
      img.setAlpha(0.95);
    }
    // Deck lip.
    const lip = this.add.rectangle(WORLD.WIDTH / 2, deckY + 0, WORLD.WIDTH, 3, 0xffffff, 0.12);
    lip.setDepth(DEPTH.ARENA_STRUCT + 1);

    // Frame edges (left/right industrial columns).
    const colL = this.add.rectangle(26, deckY - 8, 10, 420, 0x223036, 0.9);
    colL.setDepth(DEPTH.ARENA_STRUCT + 1);
    const colR = this.add.rectangle(WORLD.WIDTH - 26, deckY - 8, 10, 420, 0x223036, 0.9);
    colR.setDepth(DEPTH.ARENA_STRUCT + 1);

    // Vignette on top of everything except UI.
    const vig = this.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT / 2, 'vignette');
    vig.setDepth(DEPTH.ATMOSPHERE + 2);
    vig.setAlpha(0.66);

    this._deckTopY = deckY + 3;
  }

  _buildFighters() {
    const deckTop = this._deckTopY;
    // Feet on the deck -> sprite centre 26px above.
    const p1X = 448;
    const p2X = 832;
    const y = deckTop - 26;

    this._fighters = {};
    for (const [playerId, x] of [
      [1, p1X],
      [2, p2X],
    ]) {
      const accent = PLAYER_ACCENTS[playerId];
      const shadow = this.add.image(x, deckTop + 2, 'shadow_ellipse');
      shadow.setDepth(DEPTH.SHADOWS);
      shadow.setScale(1.1, 0.7);
      shadow.setAlpha(0.5);

      const sprite = this.add.sprite(x, y, `fighter_p${playerId}_idle`);
      sprite.setDepth(DEPTH.FIGHTERS);
      const weapon = this.add.image(x + 24, y + 2, 'weapon_handgun');
      weapon.setDepth(DEPTH.FIGHTERS + 1);
      weapon.setOrigin(0.16, 0.5);
      weapon.setVisible(false);

      // Idle animation: breathing via texture swap, blink handled by timer.
      this.time.addEvent({
        delay: 640,
        loop: true,
        callback: () => {
          if (sprite.texture.key === `fighter_p${playerId}_blink`) return;
          const nextKey = sprite.texture.key === `fighter_p${playerId}_idle`
            ? `fighter_p${playerId}_breathe`
            : `fighter_p${playerId}_idle`;
          if (this.textures.exists(nextKey)) sprite.setTexture(nextKey);
        },
      });

      // Gentle bob.
      this.tweens.add({
        targets: sprite,
        y: y - 2,
        duration: 2000,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.easeInOut',
      });

      // Occasional accent glow behind the feet.
      const glow = this.add.image(x, deckTop - 12, 'px_glow');
      glow.setDepth(DEPTH.SHADOWS - 1);
      glow.setBlendMode('ADD');
      glow.setTint(accent.color);
      glow.setAlpha(0.18);
      glow.setScale(1.4, 0.5);
      this.tweens.add({
        targets: glow,
        alpha: 0.28,
        duration: 1600,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.easeInOut',
      });

      this._fighters[playerId] = { sprite, weapon, shadow };
    }
  }

  _buildMenu() {
    this._menu = new MainMenu(this, {
      audio: this._audio,
      input: this.input,
    }).init();

    this._menu.onPlay = () => this._startMatch();
    this._menu.onControls = () => this._openControls();
    this._menu.onWinScoreChange = (value) => setWinScore(value);

    // Label above the fighters' heads.
    const p1Label = this.add
      .text(448, this._deckTopY - 74, 'P1', {
        fontFamily: FONTS.display,
        fontSize: '18px',
        fontStyle: '800',
        color: PLAYER_ACCENTS[1].hex,
        letterSpacing: 3,
      })
      .setOrigin(0.5);
    p1Label.setDepth(DEPTH.HUD - 10);
    const p2Label = this.add
      .text(832, this._deckTopY - 74, 'P2', {
        fontFamily: FONTS.display,
        fontSize: '18px',
        fontStyle: '800',
        color: PLAYER_ACCENTS[2].hex,
        letterSpacing: 3,
      })
      .setOrigin(0.5);
    p2Label.setDepth(DEPTH.HUD - 10);
  }

  _buildShutterAndControls() {
    this._shutter = new ShutterTransition(this);
    this._shutter.closeInstant();

    // Keyboard shortcuts: Enter starts, C opens controls.
    if (this.input?.keyboard) {
      this.input.keyboard.addCapture(['Enter', 'Space']);
      this.input.keyboard.on('keydown-ENTER', () => {
        if (!this._transitioning) this._startMatch();
      });
      this.input.keyboard.on('keydown-SPACE', () => {
        if (!this._transitioning) this._startMatch();
      });
      this.input.keyboard.on('keydown-C', () => {
        if (!this._transitioning) this._openControls();
      });
    }
  }

  /* ------------------------------------------------------------------ */

  _startMatch() {
    if (this._transitioning) return;
    this._transitioning = true;
    this._audio?.play('click');
    matchState.reset(getWinScore());
    this._shutter.close(260).then(() => {
      this.scene.start(SCENE_KEYS.ARENA, { fromMenu: true });
    });
  }

  _openControls() {
    if (this._transitioning) return;
    this._transitioning = true;
    this._audio?.play('ui_back');
    this._shutter.close(220).then(() => {
      this.scene.start(SCENE_KEYS.CONTROLS, { returnTo: SCENE_KEYS.MENU });
    });
  }

  shutdown() {
    if (this.input?.keyboard) this.input.keyboard.removeAllListeners();
    this._shutter?.destroy();
  }
}
