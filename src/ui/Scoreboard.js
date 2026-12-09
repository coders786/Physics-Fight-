import { DEPTH, FONTS, PALETTE, PLAYER_ACCENTS } from '../config/theme.js';
import { matchState } from '../config/matchConfig.js';

/**
 * SCOREBOARD — top-centre round indicator + score pips.
 * x:506..774, y:14..66 with 6px chamfered bottom corners.
 */
export class Scoreboard {
  constructor(scene, x, y) {
    this.scene = scene;
    this.container = scene.add.container(x, y);
    this.container.setDepth(DEPTH.HUD + 1);
    this.w = 268;
    this.h = 52;
    this._pipGroups = { 1: [], 2: [] };
    this._round = 0;
    this._build();
  }

  init() {
    return this;
  }

  _build() {
    const scene = this.scene;
    const w = this.w;
    const h = this.h;

    // Plate with chamfered bottom corners.
    const plate = scene.add.graphics();
    plate.fillStyle(PALETTE.SLATE, 0.94);
    plate.beginPath();
    plate.moveTo(-w / 2, -h / 2);
    plate.lineTo(w / 2, -h / 2);
    plate.lineTo(w / 2, h / 2 - 6);
    plate.lineTo(w / 2 - 6, h / 2);
    plate.lineTo(-w / 2 + 6, h / 2);
    plate.lineTo(-w / 2, h / 2 - 6);
    plate.closePath();
    plate.fillPath();
    plate.lineStyle(1.5, PALETTE.SLATE_EDGE, 1);
    plate.strokePath();
    plate.fillStyle(PALETTE.SKY, 1);
    plate.fillRect(-w / 2, -h / 2, w, 2);
    this.container.add(plate);

    // Round label.
    this.roundText = scene.add
      .text(0, -9, 'ROUND 1', {
        fontFamily: FONTS.display,
        fontSize: '16px',
        fontStyle: '800',
        color: '#E8F1F1',
        letterSpacing: 3,
      })
      .setOrigin(0.5);
    this.container.add(this.roundText);

    // Arena label (small, muted).
    this.arenaText = scene.add
      .text(0, 8, 'AR-01', {
        fontFamily: FONTS.mono,
        fontSize: '10px',
        color: '#7C9094',
        letterSpacing: 1.5,
      })
      .setOrigin(0.5);
    this.container.add(this.arenaText);

    // Score digits flanking the round text.
    this.scores = {};
    for (const playerId of [1, 2]) {
      const isP1 = playerId === 1;
      const accent = PLAYER_ACCENTS[playerId];
      const text = scene.add
        .text(isP1 ? -w / 2 + 27 : w / 2 - 27, -2, '0', {
          fontFamily: FONTS.display,
          fontSize: '34px',
          fontStyle: '800',
          color: accent.hex,
        })
        .setOrigin(0.5);
      this.container.add(text);
      this.scores[playerId] = text;

      // Pip row.
      for (let i = 0; i < 7; i++) {
        const px = (isP1 ? -1 : 1) * (w / 2 - 14) + (isP1 ? 1 : -1) * 0;
        const pip = scene.add.rectangle(
          isP1 ? -w / 2 + 16 + i * 9 : w / 2 - 16 - i * 9,
          h / 2 - 8,
          6,
          6,
          0x2a3a3f,
          1,
        );
        pip.setStrokeStyle(1, PALETTE.SLATE_EDGE, 1);
        this.container.add(pip);
        this._pipGroups[playerId].push(pip);
        void px;
      }
    }
  }

  setRound(roundNumber) {
    this._round = roundNumber;
    this.roundText.setText(`ROUND ${roundNumber}`);
  }

  setArena(arenaDef) {
    this.arenaText.setText(arenaDef ? `${arenaDef.id} · ${arenaDef.name}` : '');
  }

  setScore(score, winScore = matchState.winScore) {
    for (const playerId of [1, 2]) {
      const value = score?.[playerId] ?? 0;
      const accent = PLAYER_ACCENTS[playerId];
      this.scores[playerId].setText(String(value));
      const pips = this._pipGroups[playerId];
      for (let i = 0; i < pips.length; i++) {
        const filled = i < value;
        pips[i].setFillStyle(filled ? accent.color : 0x2a3a3f, 1);
        // Hide pips beyond the match target so 3/5/7 all look intentional.
        pips[i].setVisible(i < Math.min(winScore, 7));
      }
      // Pulse on change.
      if (value > 0) {
        this.scene.tweens.add({
          targets: this.scores[playerId],
          scale: { from: 1.35, to: 1 },
          duration: 260,
          ease: 'Back.easeOut',
        });
      }
    }
  }

  destroy() {
    this.container.destroy(true);
    this.container = null;
    this.scene = null;
  }
}
