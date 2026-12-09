import Phaser from 'phaser';
import { SCENE_KEYS, PALETTE, WORLD, DEPTH, FONTS, PLAYER_ACCENTS } from '../config/gameConfig.js';
import { ACTIONS, DEFAULT_BINDINGS, getBindings, setBinding, resetBindings, persistBindings, findBindingConflict, codeToLabel, BINDABLE_CODE, isModifierCode,  } from '../config/controlsConfig.js';
import { ShutterTransition } from '../ui/ShutterTransition.js';

/**
 * CONTROLS SCENE — symmetrical P1/P2 keycap boards with click-to-rebind.
 *
 * Interaction:
 *   - click a keycap  → enters "PRESS KEY..." pulsing state
 *   - next physical keydown (captured by event.code) binds, unless
 *   - duplicate  → short amber warning flash, binding unchanged
 *   - ESC cancels the pending rebind
 *   - RESET DEFAULTS restores the spec defaults
 *   - BACK returns to the menu
 */
export class ControlsScene extends Phaser.Scene {
  constructor() {
    super(SCENE_KEYS.CONTROLS);
  }

  init(data) {
    this._returnTo = data?.returnTo ?? SCENE_KEYS.MENU;
    this._fromMenu = data?.returnTo === SCENE_KEYS.ARENA;
  }

  create() {
    this.cameras.main.setBackgroundColor(PALETTE.SLATE_DEEP);
    this._audio = this.registry.get('audio');
    this._pending = null; // { playerId, actionId, entry }
    this._keycapEntries = [];

    this._buildBackdrop();
    this._buildPanels();
    this._buildFooter();
    this._shutter = new ShutterTransition(this);
    this._shutter.closeInstant();
    this._shutter.open(260);

    this._installKeyboard();
  }

  _buildBackdrop() {
    const sky = this.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT / 2, 'sky');
    sky.setTint(0x8a9a9a);
    sky.setDepth(DEPTH.SKY);
    // 52% dark-slate veil.
    const veil = this.add.rectangle(WORLD.WIDTH / 2, WORLD.HEIGHT / 2, WORLD.WIDTH, WORLD.HEIGHT, 0x0d1316, 0.52);
    veil.setDepth(DEPTH.SKY + 1);
    const vig = this.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT / 2, 'vignette');
    vig.setDepth(DEPTH.ATMOSPHERE);
    vig.setAlpha(0.7);

    this.add
      .text(640, 74, 'CONTROLS', {
        fontFamily: FONTS.display,
        fontSize: '54px',
        fontStyle: '800',
        color: '#EDF6F5',
        letterSpacing: 10,
      })
      .setOrigin(0.5)
      .setDepth(DEPTH.HUD);

    this.add
      .text(640, 108, 'CLICK A KEYCAP TO REBIND  ·  ESC CANCELS  ·  KEYS SAVE INSTANTLY', {
        fontFamily: FONTS.display,
        fontSize: '14px',
        fontStyle: '600',
        color: '#7FA39F',
        letterSpacing: 2.6,
      })
      .setOrigin(0.5)
      .setDepth(DEPTH.HUD);
  }

  _buildPanels() {
    const panelW = 440;
    const panelH = 396;
    const gutter = 40;
    // Panels start below the title + subtitle band (title stays at y=74).
    const y = 352;
    const leftX = 640 - gutter / 2 - panelW / 2;
    const rightX = 640 + gutter / 2 + panelW / 2;

    this._buildPanel(1, leftX, y, panelW, panelH);
    this._buildPanel(2, rightX, y, panelW, panelH);
  }

  _buildPanel(playerId, cx, cy, panelW, panelH) {
    const accent = PLAYER_ACCENTS[playerId];
    const left = cx - panelW / 2;
    const top = cy - panelH / 2;

    const panel = this.add.rectangle(cx, cy, panelW, panelH, PALETTE.SLATE, 0.94);
    panel.setStrokeStyle(1.5, PALETTE.SLATE_EDGE, 1);
    panel.setDepth(DEPTH.HUD);
    const cap = this.add.rectangle(cx, top + 2, panelW, 4, accent.color, 1);
    cap.setDepth(DEPTH.HUD + 1);

    // Header.
    this.add
      .text(left + 24, top + 30, `PLAYER ${playerId}`, {
        fontFamily: FONTS.display,
        fontSize: '28px',
        fontStyle: '800',
        color: accent.hex,
        letterSpacing: 3,
      })
      .setDepth(DEPTH.HUD + 1);
    this.add
      .text(left + 24, top + 68, playerId === 1 ? 'LEFT SIDE OF KEYBOARD' : 'RIGHT SIDE OF KEYBOARD', {
        fontFamily: FONTS.display,
        fontSize: '12px',
        fontStyle: '600',
        color: '#7C9094',
        letterSpacing: 2,
      })
      .setDepth(DEPTH.HUD + 1);

    // Rows.
    const rowStartY = top + 108;
    const rowH = 47;
    const bindings = getBindings();

    ACTIONS.forEach((action, i) => {
      const rowY = rowStartY + i * rowH;
      const label = this.add
        .text(left + 22, rowY, action.label.toUpperCase(), {
          fontFamily: FONTS.display,
          fontSize: '15px',
          fontStyle: '600',
          color: '#CFE0DE',
          letterSpacing: 1.0,
          // Keep every label inside its column; the longest ("CROUCH / AIM DOWN")
          // used to run under the keycap.
          wordWrap: { width: panelW - 180, useAdvancedWrap: false },
        })
        .setOrigin(0, 0.5)
        .setDepth(DEPTH.HUD + 1);

      const entry = this._buildKeycap(left + panelW - 150, rowY, bindings[playerId][action.id], (capEntry) => {
        this._beginRebind(playerId, action.id, capEntry);
      });
      entry.playerId = playerId;
      entry.actionId = action.id;
      entry.label = label;
      this._keycapEntries.push(entry);
    });

    // Hint text at the bottom of each panel.
    const hint = playerId === 1
      ? 'GHOSTING? REBIND DASH TO  /  OR  NUM 0'
      : 'GHOSTING? REBIND DASH TO  /  OR  NUM 0';
    this.add
      .text(cx, top + panelH - 20, hint, {
        fontFamily: FONTS.display,
        fontSize: '11px',
        fontStyle: '600',
        color: '#5F797C',
        letterSpacing: 1.4,
      })
      .setOrigin(0.5)
      .setDepth(DEPTH.HUD + 1);
  }

  _buildKeycap(x, y, code, onClick) {
    const w = 126;
    const h = 34;
    const container = this.add.container(x, y).setDepth(DEPTH.HUD + 2);

    const bg = this.add.rectangle(0, 0, w, h, PALETTE.SLATE_PANEL, 0.98);
    bg.setStrokeStyle(1.5, PALETTE.SLATE_EDGE, 1);
    bg.setInteractive({ useHandCursor: true });

    const topEdge = this.add.rectangle(0, -h / 2 + 2, w - 2, 1.6, 0xffffff, 0.1);
    const text = this.add
      .text(0, 0, codeToLabel(code), {
        fontFamily: FONTS.display,
        fontSize: '18px',
        fontStyle: '700',
        color: '#DCE8E8',
        letterSpacing: 1,
      })
      .setOrigin(0.5);

    container.add([bg, topEdge, text]);

    const entry = {
      container,
      bg,
      text,
      topEdge,
      code,
      pending: false,
      warningTimer: null,
      pulseTween: null,
      setCode: (nextCode, { silent = false } = {}) => {
        entry.code = nextCode;
        text.setText(codeToLabel(nextCode));
        if (!silent) {
          this.tweens.add({
            targets: container,
            scaleX: { from: 1.04, to: 1 },
            scaleY: { from: 1.04, to: 1 },
            duration: 160,
            ease: 'Back.easeOut',
          });
        }
      },
    };

    bg.on('pointerover', () => {
      if (entry.pending) return;
      bg.setFillStyle(PALETTE.SLATE_EDGE, 1);
      this._audio?.play('hover');
    });
    bg.on('pointerout', () => {
      if (entry.pending) return;
      bg.setFillStyle(PALETTE.SLATE_PANEL, 0.98);
    });
    bg.on('pointerdown', () => {
      this._audio?.play('click');
      onClick(entry);
    });

    return entry;
  }

  _beginRebind(playerId, actionId, entry) {
    // Cancel any previous pending rebind.
    for (const e of this._keycapEntries) {
      if (e.pending && e !== entry) this._cancelRebind(e);
    }

    entry.pending = true;
    entry.setCode(entry.code, { silent: true });
    entry.text.setText('PRESS KEY...');
    entry.text.setColor('#EAD59A');
    entry.bg.setStrokeStyle(1.5, PALETTE.BRASS, 1);
    entry.pulseTween = this.tweens.add({
      targets: entry.bg,
      alpha: { from: 1, to: 0.6 },
      duration: 460,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });
    this._pending = { playerId, actionId, entry };
  }

  _cancelRebind(entry) {
    entry.pending = false;
    entry.pulseTween?.stop();
    entry.pulseTween = null;
    entry.bg.setAlpha(1);
    entry.bg.setStrokeStyle(1.5, PALETTE.SLATE_EDGE, 1);
    entry.text.setColor('#DCE8E8');
    entry.text.setText(codeToLabel(entry.code));
    if (this._pending?.entry === entry) this._pending = null;
  }

  _rejectDuplicate(entry, conflict) {
    this._audio?.play('empty');
    entry.text.setText('IN USE');
    entry.text.setColor('#E8A64A');
    entry.bg.setStrokeStyle(2, 0xe0a13b, 1);
    this.tweens.add({
      targets: entry.container,
      x: { from: entry.container.x - 3, to: entry.container.x },
      duration: 60,
      yoyo: true,
      repeat: 1,
    });
    conflict.entry?.label?.setColor('#E8A64A');
    this.time.delayedCall(700, () => {
      if (conflict.entry) conflict.entry.label?.setColor('#CFE0DE');
      this._cancelRebind(entry);
    });
  }

  _installKeyboard() {
    if (!this.input?.keyboard) return;
    this.input.keyboard.addCapture(['Escape']);
    this.input.keyboard.on('keydown', (event) => {
      if (!this._pending) {
        if (event.code === 'Escape') this._goBack();
        return;
      }
      event.preventDefault?.();
      if (event.code === 'Escape') {
        const entry = this._pending.entry;
        this._cancelRebind(entry);
        return;
      }
      this._commitRebind(event.code);
    });
  }

  _commitRebind(code) {
    const { playerId, actionId, entry } = this._pending;
    if (!BINDABLE_CODE.test(code)) {
      // Unsupported key: flash an amber reject but stay listening.
      entry.text.setText('UNSUPPORTED');
      entry.text.setColor('#E8A64A');
      this.time.delayedCall(500, () => {
        if (entry.pending) entry.text.setText('PRESS KEY...');
        if (entry.pending) entry.text.setColor('#EAD59A');
      });
      return;
    }

    const conflict = findBindingConflict(playerId, actionId, code);
    if (conflict) {
      const conflictEntry = this._keycapEntries.find(
        (e) => e.playerId === conflict.playerId && e.actionId === conflict.actionId,
      );
      this._rejectDuplicate(entry, { ...conflict, entry: conflictEntry });
      return;
    }

    setBinding(playerId, actionId, code);
    persistBindings();
    entry.pending = false;
    entry.pulseTween?.stop();
    entry.pulseTween = null;
    entry.bg.setAlpha(1);
    entry.bg.setStrokeStyle(1.5, PALETTE.SLATE_EDGE, 1);
    entry.text.setColor('#DCE8E8');
    entry.setCode(code);
    this._pending = null;
    this._audio?.play('click');

    // Modifier hint.
    if (isModifierCode(code)) {
      this._toast('MODIFIER BOUND — IF YOUR KEYBOARD GHOSTS, TRY  /  OR  NUM 0', 0xd8b05a);
    }
  }

  _toast(message, color = PALETTE.BRASS) {
    const bg = this.add.rectangle(640, 660, 720, 40, PALETTE.INK, 0.9).setDepth(DEPTH.HUD + 5);
    bg.setStrokeStyle(1, PALETTE.SLATE_EDGE, 1);
    const text = this.add
      .text(640, 660, message, {
        fontFamily: FONTS.display,
        fontSize: '15px',
        fontStyle: '700',
        color: '#E8F1F1',
        letterSpacing: 2,
      })
      .setOrigin(0.5)
      .setDepth(DEPTH.HUD + 6);
    bg.setAlpha(0);
    text.setAlpha(0);
    this.tweens.add({ targets: [bg, text], alpha: 1, duration: 150 });
    this.tweens.add({
      targets: [bg, text],
      alpha: 0,
      delay: 1600,
      duration: 240,
      onComplete: () => {
        bg.destroy();
        text.destroy();
      },
    });
    void color;
  }

  _buildFooter() {
    this._resetButton = this._makeFooterButton(500, 620, 'RESET DEFAULTS', () => {
      resetBindings();
      this._refreshKeycaps();
      this._toast('DEFAULTS RESTORED');
    });
    this._backButton = this._makeFooterButton(780, 620, 'BACK', () => this._goBack());
  }

  _makeFooterButton(x, y, label, onClick) {
    const w = 200;
    const h = 44;
    const bg = this.add.rectangle(x, y, w, h, PALETTE.SLATE_PANEL, 0.94).setDepth(DEPTH.HUD + 2);
    bg.setStrokeStyle(1.5, PALETTE.SLATE_EDGE, 1);
    bg.setInteractive({ useHandCursor: true });
    const text = this.add
      .text(x, y, label, {
        fontFamily: FONTS.display,
        fontSize: '19px',
        fontStyle: '800',
        color: '#DCE8E8',
        letterSpacing: 3,
      })
      .setOrigin(0.5)
      .setDepth(DEPTH.HUD + 3);

    bg.on('pointerover', () => {
      bg.setFillStyle(PALETTE.SLATE_EDGE, 1);
      bg.setStrokeStyle(1.5, PALETTE.P1_LIGHT, 1);
      text.setColor('#FFFFFF');
      this._audio?.play('hover');
    });
    bg.on('pointerout', () => {
      bg.setFillStyle(PALETTE.SLATE_PANEL, 0.94);
      bg.setStrokeStyle(1.5, PALETTE.SLATE_EDGE, 1);
      text.setColor('#DCE8E8');
    });
    bg.on('pointerdown', () => {
      this._audio?.play('click');
      onClick();
    });
    return { bg, text };
  }

  _refreshKeycaps() {
    const bindings = getBindings();
    for (const entry of this._keycapEntries) {
      if (entry.pending) continue;
      const code = bindings[entry.playerId]?.[entry.actionId];
      if (code) entry.setCode(code, { silent: true });
    }
  }

  _goBack() {
    this._audio?.play('ui_back');
    this._shutter.close(200).then(() => {
      this.scene.start(this._returnTo ?? SCENE_KEYS.MENU);
    });
  }

  shutdown() {
    this.input?.keyboard?.removeAllListeners();
    for (const entry of this._keycapEntries) {
      entry.pulseTween?.stop();
      entry.pulseTween = null;
    }
    this._keycapEntries = [];
    this._shutter?.destroy();
  }
}

export { DEFAULT_BINDINGS, Phaser };
