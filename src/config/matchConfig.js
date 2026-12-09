import { WORLD } from './gameConfig.js';

/**
 * MATCH CONFIG — round pacing, score rules and match-length persistence.
 *
 * All durations are milliseconds and are read by RoundManager. Changing the
 * pacing here is the ONLY place needed to re-time the round loop.
 */

export const MATCH_CONFIG = Object.freeze({
  /** Valid first-to-N targets. The menu persists the choice. */
  WIN_SCORES: Object.freeze([3, 5, 7]),
  DEFAULT_WIN_SCORE: WORLD.DEFAULT_WIN_SCORE,

  /** Fast arcade pacing. Total elimination -> next combat ~= 2.9s. */
  SHUTTER_OPEN_MS: 280,
  ROUND_INTRO_MS: 850,
  ROUND_INTRO_ROUND_TEXT_MS: 550,
  ROUND_INTRO_FIGHT_MS: 300,
  KO_FREEZE_MS: 520,
  KO_HITSTOP_MS: 50,
  KO_SLOWMO_SCALE: 0.18,
  RESULT_BANNER_MS: 1250,
  RESULT_SLOWMO_SCALE: 0.5,
  SHUTTER_CLOSE_MS: 280,
  BLACK_HOLD_MS: 160,

  /** Two fixed physics ticks (~33.3ms) to detect a simultaneous DRAW. */
  DRAW_WINDOW_TICKS: 2,

  /** Damage-dedupe cooldowns (ms) keyed by interaction class. */
  DEDUPE_MS: Object.freeze({
    continuous: 90,
    bouncing: 45,
    single: 0,
  }),

  /** Arena rotation: shuffle a bag, refill when exhausted, never repeat back-to-back. */
  ARENA_BAG_REPEAT_GUARD: true,
});

const STORAGE_KEY = 'physicsFight.match.v1';

function safeGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* no-op */
  }
}

/**
 * Reads the persisted match length. Deliberately uncached: it is called once
 * per match (MenuScene/CONTROLS), localStorage reads are synchronous and
 * cheap, and a stale module-level cache made a freshly written value invisible.
 */
export function getWinScore() {
  const stored = Number(safeGet(STORAGE_KEY));
  return MATCH_CONFIG.WIN_SCORES.includes(stored)
    ? stored
    : MATCH_CONFIG.DEFAULT_WIN_SCORE;
}

export function setWinScore(value) {
  const next = MATCH_CONFIG.WIN_SCORES.includes(Number(value))
    ? Number(value)
    : MATCH_CONFIG.DEFAULT_WIN_SCORE;
  safeSet(STORAGE_KEY, String(next));
  return next;
}

export function cycleWinScore(direction = 1) {
  const list = MATCH_CONFIG.WIN_SCORES;
  const idx = list.indexOf(getWinScore());
  const next = list[(idx + direction + list.length) % list.length];
  return setWinScore(next);
}

/** Cross-scene match state. Lives outside Phaser so Results/Rematch stay simple. */
export const matchState = {
  /** @type {{1:number, 2:number}} */
  score: { 1: 0, 2: 0 },
  winScore: MATCH_CONFIG.DEFAULT_WIN_SCORE,
  round: 0,
  roundsPlayed: 0,
  draws: 0,
  kos: { 1: 0, 2: 0 },
  arenaHistory: [],
  winnerId: 0,
  lastRound: null,

  reset(winScore = getWinScore()) {
    this.score = { 1: 0, 2: 0 };
    this.winScore = winScore;
    this.round = 0;
    this.roundsPlayed = 0;
    this.draws = 0;
    this.kos = { 1: 0, 2: 0 };
    this.arenaHistory = [];
    this.winnerId = 0;
    this.lastRound = null;
    return this;
  },

  addPoint(playerId) {
    this.score[playerId] += 1;
  },

  isMatchOver() {
    return this.score[1] >= this.winScore || this.score[2] >= this.winScore;
  },

  decideWinner() {
    const { 1: p1, 2: p2 } = this.score;
    this.winnerId = p1 > p2 ? 1 : p2 > p1 ? 2 : 0;
    return this.winnerId;
  },
};
