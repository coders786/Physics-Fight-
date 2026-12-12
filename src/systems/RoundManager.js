import { MATCH_CONFIG, matchState } from '../config/matchConfig.js';

/**
 * ROUND MANAGER — strict finite state machine.
 *
 * States (timings in ms, all sourced from matchConfig):
 *   LOADING (0) → SHUTTER_OPEN (280) → ROUND_INTRO (850) → COMBAT (indefinite)
 *   → KO_FREEZE (520) → RESULT_BANNER (1250) → SHUTTER_CLOSE (280)
 *   → BLACK_HOLD (160) → [LOADING | RESULTS]
 *
 * Guarantees:
 *   - one arena load per round no matter how many events fire
 *   - scores are written exactly once per resolved round
 *   - draw detection comes from CombatManager (tick-based), never wall-clock
 *   - input and damage are gated by the state, so KO'd fighters can't act
 */
export const ROUND_STATE = Object.freeze({
  LOADING: 'LOADING',
  SHUTTER_OPEN: 'SHUTTER_OPEN',
  ROUND_INTRO: 'ROUND_INTRO',
  COMBAT: 'COMBAT',
  KO_FREEZE: 'KO_FREEZE',
  RESULT_BANNER: 'RESULT_BANNER',
  SHUTTER_CLOSE: 'SHUTTER_CLOSE',
  BLACK_HOLD: 'BLACK_HOLD',
  MATCH_OVER: 'MATCH_OVER',
});

export class RoundManager {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { arena, arenaLoad, combat, weapons, effects, audio, hud, banner, fighters, input, physics, pickups }
    this.state = ROUND_STATE.LOADING;
    this.stateEnteredAt = 0;
    this.stateTimer = 0;
    this.roundNumber = 0;
    this.roundResult = null;
    this._started = false;
    this._resolvedThisRound = false;
    this._pendingResult = null;
    /** @type {Set<Function>} state observers (HUD, dev overlay, later chunks) */
    this._stateObservers = new Set();
    this._onMatchOver = null;
    this._tickHandler = this._update.bind(this);
    this._advanceAt = Infinity;
    this._stats = null;
    this._blackHoldCall = null;
  }

  init() {
    this._installEvents();
    this.state = ROUND_STATE.LOADING;
    this._started = false;
    return this;
  }

  _installEvents() {
    // Round timing is driven from the scene update (render-rate) rather than
    // fixed physics ticks, so UI banners animate smoothly during hit-stop.
    this.scene.events.on('update', this._tickHandler, this);
  }

  /** Called once when ArenaScene is ready to run. */
  start() {
    matchState.round = 0;
    this.roundNumber = 0;
    this._started = true;
    this._enter(ROUND_STATE.LOADING);
  }

  /**
   * Observe state transitions. Multiple observers are supported so a later
   * chunk can subscribe without displacing the HUD's listener.
   * @returns {() => void} unsubscribe
   */
  onStateChange(fn) {
    if (typeof fn !== 'function') return () => {};
    this._stateObservers.add(fn);
    return () => this._stateObservers.delete(fn);
  }

  onMatchOver(fn) {
    this._onMatchOver = fn;
  }

  /* ------------------------------------------------------------------ */
  /*  State machine                                                     */
  /* ------------------------------------------------------------------ */

  _enter(state) {
    const prev = this.state;
    this.state = state;
    this.stateEnteredAt = this.scene.time.now;
    this.stateTimer = 0;
    for (const fn of [...this._stateObservers]) {
      try {
        fn(state, prev);
      } catch (error) {
        console.error('[RoundManager] state observer threw:', error);
      }
    }
    this._handleStateEnter(state);
  }

  _handleStateEnter(state) {
    const now = this.scene.time.now;
    switch (state) {
      case ROUND_STATE.LOADING: {
        this.roundNumber += 1;
        matchState.round = this.roundNumber;
        this._resolvedThisRound = false;
        this.roundResult = null;
        this._pendingResult = null;
        this.$.input.setSuspended(true);
        this.$.combat.setDamageEnabled(false);
        this.$.banner?.hide?.();
        this.$.hud?.setRound(this.roundNumber, this.$.arena.currentDef);

        const loadStart = performance.now();
        this.$.arenaLoad();
        const loadMs = performance.now() - loadStart;
        if (loadMs > 16) {
          console.warn(`[RoundManager] arena load took ${loadMs.toFixed(2)}ms (target <16ms)`);
        }
        this.$.combat.resetRound();
        this.$.weapons.resetRound();
        this.$.hud?.setRound(this.roundNumber, this.$.arena.currentDef);
        this.$.hud?.setArena(this.$.arena.currentDef);
        this.$.hud?.setWeapon(this.$.weapons.roundWeapon);
        this.$.hud?.setWeaponPair?.(this.$.weapons.roundPairIds);
        this._enter(ROUND_STATE.SHUTTER_OPEN);
        break;
      }
      case ROUND_STATE.SHUTTER_OPEN: {
        this._lockFighters();
        this.$.effects.animateShutter(false, MATCH_CONFIG.SHUTTER_OPEN_MS);
        this._advanceAt = now + MATCH_CONFIG.SHUTTER_OPEN_MS;
        break;
      }
      case ROUND_STATE.ROUND_INTRO: {
        this._lockFighters();
        this.$.banner?.setWeaponReveal?.(
          this.$.weapons.roundPairIds,
          Object.fromEntries(
            Object.entries(this.$.weapons.states ?? {}).length
              ? Object.values(this.$.weapons.states).map((s) => [s.def.id, s.def])
              : [],
          ),
        );
        this.$.banner?.showRoundIntro?.(this.roundNumber, {
          roundMs: MATCH_CONFIG.ROUND_INTRO_ROUND_TEXT_MS,
          fightMs: MATCH_CONFIG.ROUND_INTRO_FIGHT_MS,
        });
        this.$.audio?.play('round_intro');
        this._advanceAt = now + MATCH_CONFIG.ROUND_INTRO_MS;
        break;
      }
      case ROUND_STATE.COMBAT: {
        this.$.input.setSuspended(false);
        for (const f of this.$.fighters) {
          if (!f.eliminated) f.canAct = true;
        }
        this.$.combat.setDamageEnabled(true);
        this.$.banner?.showFight?.();
        this.$.audio?.play('fight');
        this.$.pickups?.scheduleNextRound?.(this.$.arena.currentDef);
        break;
      }
      case ROUND_STATE.KO_FREEZE: {
        this._lockFighters();
        this.$.input.setSuspended(true);
        this.$.effects.hitStop(MATCH_CONFIG.KO_HITSTOP_MS);
        this.$.effects.setSlowMotion(MATCH_CONFIG.KO_SLOWMO_SCALE, MATCH_CONFIG.KO_FREEZE_MS);
        this._advanceAt = now + MATCH_CONFIG.KO_FREEZE_MS;
        break;
      }
      case ROUND_STATE.RESULT_BANNER: {
        this._applyRoundScore();
        this.$.effects.setSlowMotion(MATCH_CONFIG.RESULT_SLOWMO_SCALE, MATCH_CONFIG.RESULT_BANNER_MS);
        this.$.banner?.showResult?.(this.roundResult);
        this.$.audio?.play(this.roundResult?.outcome === 'win' ? 'win' : 'draw');
        this.$.hud?.setScore(matchState.score);
        this._advanceAt = now + MATCH_CONFIG.RESULT_BANNER_MS;
        break;
      }
      case ROUND_STATE.SHUTTER_CLOSE: {
        this.$.effects.animateShutter(true, MATCH_CONFIG.SHUTTER_CLOSE_MS);
        this._advanceAt = now + MATCH_CONFIG.SHUTTER_CLOSE_MS;
        break;
      }
      case ROUND_STATE.BLACK_HOLD: {
        this.$.effects.clearSlowMotion();
        this._advanceAt = Infinity;
        // Teardown happens AFTER the black hold so nothing pops visually.
        this._blackHoldCall = this.scene.time.delayedCall(MATCH_CONFIG.BLACK_HOLD_MS, () =>
          this._afterBlackHold(),
        );
        break;
      }
      case ROUND_STATE.MATCH_OVER: {
        this.$.input.setSuspended(true);
        break;
      }
      default:
        break;
    }
  }

  _lockFighters() {
    for (const f of this.$.fighters) f.canAct = false;
  }

  /** CombatManager: first elimination on tick T — freeze, keep window open. */
  onFirstElimination(playerId, cause) {
    void playerId;
    void cause;
    if (this.state !== ROUND_STATE.COMBAT) return;
    this._enter(ROUND_STATE.KO_FREEZE);
  }

  /** CombatManager: final result after the draw window closed. */
  onRoundResolved(result, stats) {
    if (this._resolvedThisRound) return;
    this._resolvedThisRound = true;
    this._stats = stats;
    this.roundResult = { ...result, stats };
    matchState.lastRound = this.roundResult;
    if (this.state === ROUND_STATE.KO_FREEZE) {
      this._pendingResult = this.roundResult;
    }
  }

  /** Write score exactly once per resolved round. */
  _applyRoundScore() {
    const result = this.roundResult;
    if (!result) return;
    if (result.outcome === 'win') {
      matchState.addPoint(result.winnerId);
      matchState.kos[result.winnerId] = (matchState.kos[result.winnerId] || 0) + 1;
    } else {
      matchState.draws += 1;
    }
    matchState.roundsPlayed += 1;
  }

  /** Live match score, read by the dev overlay. */
  get score() {
    return matchState.score;
  }

  /* ------------------------------------------------------------------ */
  /*  Debug hooks (dev overlay only; no-ops in production)              */
  /* ------------------------------------------------------------------ */

  /**
   * Jump straight to a specific arena. Used by the dev overlay's 1..0 keys.
   * Re-enters LOADING so the full round scaffolding (fighters, weapons, HUD)
   * rebuilds exactly as it would between rounds.
   */
  debugLoadArena(arenaId) {
    this._debugArenaId = arenaId;
    this._resolvedThisRound = false;
    this.roundResult = null;
    this._pendingResult = null;
    this._enter(ROUND_STATE.LOADING);
    this._debugArenaId = null;
  }

  /** Restart the current round in place (F2). */
  debugRestart() {
    this._resolvedThisRound = false;
    this.roundResult = null;
    this._pendingResult = null;
    // LOADING increments roundNumber; step it back so a restart does not look
    // like a new round to the score/HUD.
    if (this.roundNumber > 0) this.roundNumber -= 1;
    this._enter(ROUND_STATE.LOADING);
  }

  _afterBlackHold() {
    this._blackHoldCall = null;
    // Reset the round-scoped systems here. The arena itself is torn down by
    // ArenaScene._loadArenaRound(), so a body-leak check at this point would
    // always see the live arena and fighters. Verify cleanliness there instead.
    this.$.combat.reset();
    this.$.weapons.reset();
    if (matchState.isMatchOver()) {
      matchState.decideWinner();
      this._enter(ROUND_STATE.MATCH_OVER);
      this._onMatchOver?.(matchState);
      return;
    }
    this.scene.time.delayedCall(0, () => this._enter(ROUND_STATE.LOADING));
  }

  /* ------------------------------------------------------------------ */
  /*  Update                                                            */
  /* ------------------------------------------------------------------ */

  _update() {
    if (!this._started) return;
    const now = this.scene.time.now;

    if (this.state === ROUND_STATE.KO_FREEZE) {
      // Wait for both the freeze duration AND the combat resolution, which is
      // gated by the 2-tick draw window.
      if (now - this.stateEnteredAt >= MATCH_CONFIG.KO_FREEZE_MS && this._pendingResult) {
        this.roundResult = this._pendingResult;
        this._pendingResult = null;
        this._enter(ROUND_STATE.RESULT_BANNER);
      }
      return;
    }

    if (now < this._advanceAt) return;

    const next = {
      [ROUND_STATE.SHUTTER_OPEN]: ROUND_STATE.ROUND_INTRO,
      [ROUND_STATE.ROUND_INTRO]: ROUND_STATE.COMBAT,
      [ROUND_STATE.RESULT_BANNER]: ROUND_STATE.SHUTTER_CLOSE,
      [ROUND_STATE.SHUTTER_CLOSE]: ROUND_STATE.BLACK_HOLD,
    }[this.state];

    if (next) this._enter(next);
  }

  /* ------------------------------------------------------------------ */

  reset() {
    this.state = ROUND_STATE.LOADING;
    this.roundNumber = 0;
    this.roundResult = null;
    this._resolvedThisRound = false;
    this._pendingResult = null;
    this._started = false;
    this._advanceAt = Infinity;
    this._blackHoldCall?.remove?.();
    this._blackHoldCall = null;
    this.scene.events.off('update', this._tickHandler, this);
  }

  destroy() {
    this.scene.events.off('update', this._tickHandler, this);
    this._blackHoldCall?.remove?.();
    this._blackHoldCall = null;
    this._stateObservers.clear();
    this._onMatchOver = null;
    this.scene = null;
  }
}
