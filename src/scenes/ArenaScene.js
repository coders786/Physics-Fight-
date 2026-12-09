import Phaser from 'phaser';
import { SCENE_KEYS, PALETTE, WORLD, DEPTH } from '../config/gameConfig.js';
import { matchState } from '../config/matchConfig.js';
import { PhysicsManager } from '../systems/PhysicsManager.js';
import { InputManager } from '../systems/InputManager.js';
import { EffectsManager } from '../systems/EffectsManager.js';
import { AudioManager } from '../systems/AudioManager.js';
import { CombatManager } from '../systems/CombatManager.js';
import { ContactManager } from '../systems/ContactManager.js';
import { WeaponManager } from '../systems/WeaponManager.js';
import { ProjectileSystem } from '../systems/ProjectileSystem.js';
import { DestructionManager } from '../systems/DestructionManager.js';
import { ArenaManager } from '../systems/ArenaManager.js';
import { PickupManager } from '../systems/PickupManager.js';
import { RoundManager, ROUND_STATE } from '../systems/RoundManager.js';
import { Fighter } from '../entities/Fighter.js';
import { HUD } from '../ui/HUD.js';
import { ResultBanner } from '../ui/ResultBanner.js';
import { DevOverlay } from '../ui/DevOverlay.js';
import { OffScreenIndicator } from '../ui/OffScreenIndicator.js';
import { GhostKeycaps } from '../ui/GhostKeycaps.js';

/**
 * ARENA SCENE — authoritative gameplay host.
 *
 * This scene owns lifecycle and wiring only; all rules live in the managers.
 * It stays deliberately concise (< 280 lines) so Chunk 2 can extend physics and
 * destruction without touching scene plumbing.
 *
 * Frame order:
 *   update(dt)
 *     → input.poll()
 *     → camera shake / effects.update()
 *     → physics.update()  → fixed ticks → fighter.updateTick + solver + combat
 *     → projectile visuals / HUD updates / round FSM timers
 */
export class ArenaScene extends Phaser.Scene {
  constructor() {
    super(SCENE_KEYS.ARENA);
  }

  init(data) {
    this._entryData = data ?? {};
  }

  create() {
    this.cameras.main.setBackgroundColor(PALETTE.SKY_HEX);
    this.cameras.main.setBounds(0, 0, WORLD.WIDTH, WORLD.HEIGHT);
    this.cameras.main.setZoom(1);
    this.cameras.main.setRotation(0);
    this.cameras.main.centerOn(WORLD.WIDTH / 2, WORLD.HEIGHT / 2);

    this._audio = this.registry.get('audio') ?? new AudioManager().init();
    this.registry.set('audio', this._audio);

    this._buildStaticBackground();

    // ---- Managers (order matters: physics + input first) ----
    this._physics = new PhysicsManager(this).init();
    this._input = new InputManager(this).init();
    this._effects = new EffectsManager(this, { physics: this._physics }).init();

    this._fighters = [1, 2].map((playerId) => {
      const fighter = new Fighter(this, {
        physics: this._physics,
        input: this._input,
        effects: this._effects,
        audio: this._audio,
        world: this,
      });
      fighter.init();
      fighter.playerId = playerId;
      return fighter;
    });

    this._destruction = new DestructionManager(this, {
      physics: this._physics,
      effects: this._effects,
      audio: this._audio,
    }).init();

    this._arena = new ArenaManager(this, {
      physics: this._physics,
      effects: this._effects,
      audio: this._audio,
      destruction: this._destruction,
    }).init();

    this._combat = new CombatManager(this, {
      physics: this._physics,
      fighters: this._fighters,
      effects: this._effects,
      audio: this._audio,
      round: null, // wired below
    }).init();

    this._contact = new ContactManager(this, {
      physics: this._physics,
      combat: this._combat,
      effects: this._effects,
      audio: this._audio,
    }).init();

    this._projectiles = new ProjectileSystem(this, {
      physics: this._physics,
      combat: this._combat,
      effects: this._effects,
      audio: this._audio,
      destruction: this._destruction,
    }).init();
    this._projectiles.setFighters(this._fighters);

    this._weapons = new WeaponManager(this, {
      projectiles: this._projectiles,
      effects: this._effects,
      audio: this._audio,
      combat: this._combat,
    }).init();

    this._pickups = new PickupManager(this, {
      physics: this._physics,
      effects: this._effects,
      audio: this._audio,
    }).init();

    // ---- UI ----
    this._hud = new HUD(this, { audio: this._audio, input: this._input }).init();
    this._banner = new ResultBanner(this, { audio: this._audio }).init();

    // ---- Round FSM ----
    this._round = new RoundManager(this, {
      arena: this._arena,
      arenaLoad: () => this._loadArenaRound(),
      combat: this._combat,
      weapons: this._weapons,
      effects: this._effects,
      audio: this._audio,
      hud: this._hud,
      banner: this._banner,
      fighters: this._fighters,
      input: this._input,
      physics: this._physics,
      pickups: this._pickups,
    }).init();
    this._combat.round = this._round;

    this._round.onMatchOver((state) => this._goToResults(state));

    // Round 1 only: hover the jump keycap over each fighter for 4s.
    this._round.onStateChange((state) => {
      if (state === ROUND_STATE.COMBAT && this._round.roundNumber === 1) {
        this._ghostKeycaps?.show();
      }
      if (state !== ROUND_STATE.COMBAT) {
        this._ghostKeycaps?.hide();
      }
    });

    this._hud.onPauseChange((paused) => {
      if (paused) this._physics.pause();
      else this._physics.resume();
    });

    this._installGlobalKeys();

    // Shutters start closed and open on SHUTTER_OPEN state.
    this._effects.closeShutterInstant();

    // Fixed-tick gameplay: fighter controllers run before the solver.
    this._physics.onStep(() => {
      for (const fighter of this._fighters) {
        fighter.updateTick(this._physics.tick, 1000 / 60);
        if (fighter.canAct && !fighter.eliminated) {
          this._weapons.update(1000 / 60, {
            fighter,
            intent: fighter._intent ?? { fireHeld: false },
            aiming: { angle: fighter.aimAngle },
          });
        }
      }
    });

    /**
     * Heavy-object contacts run AFTER the solver, so overlap depths and
     * relative speeds are the resolved ones rather than the pre-step guesses.
     */
    this._physics.onStep(() => {
      // Approach speeds must be sampled BEFORE the solver stops the bodies.
      this._contact.capturePreStep(this._fighters);
    });
    this._physics.onAfterStep((tick) => {
      this._contact.update(tick, this._fighters);
    });

    // Smash-style edge arrows keep a fighter trackable once they fall past the
    // frame but have not yet crossed KILL_Y.
    this._offScreen = new OffScreenIndicator(this);

    // Round 1 of every match teaches the jump key by hovering it over each
    // fighter for 4s (Mario 1-1: teach with layout, not text).
    this._ghostKeycaps = new GhostKeycaps(this);

    // Developer overlay + debug hotkeys (spec 1.10). Constructed only in dev
    // builds; Vite removes the branch and the DevOverlay module from production.
    if (import.meta.env.DEV) {
      this._devOverlay = new DevOverlay(this, {
        physics: this._physics,
        round: this._round,
        arena: this._arena,
        combat: this._combat,
        fighters: this._fighters,
        effects: this._effects,
      });
    }

    // Particle/weapon visual sync happens on render frames (not fixed ticks).
    this._frameAccum = 0;
    this._round.start();

    // Handle scene teardown exactly once, even if the scene is restarted.
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this._shutdown());
    window.__PHYSICS_FIGHT__ = this; // QA hook (read-only usage in tests)
  }

  /* ------------------------------------------------------------------ */
  /*  Static backdrop (survives arena swaps)                            */
  /* ------------------------------------------------------------------ */

  _buildStaticBackground() {
    this.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT / 2, 'sky').setDepth(DEPTH.SKY);
    const far = this.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT - 6, 'skyline_far');
    far.setOrigin(0.5, 1).setDepth(DEPTH.SKYLINE - 1).setAlpha(0.42);
    const near = this.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT - 10, 'skyline');
    near.setOrigin(0.5, 1).setDepth(DEPTH.SKYLINE).setAlpha(0.8);
    this._staticLayers = [far, near];
    this.tweens.add({
      targets: near,
      x: WORLD.WIDTH / 2 + 18,
      duration: 26000,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });
  }

  /* ------------------------------------------------------------------ */
  /*  Round wiring                                                      */
  /* ------------------------------------------------------------------ */

  /** Called by RoundManager at LOADING: build arena, spawn fighters, equip. */
  _loadArenaRound() {
    // Tear down previous round first.
    this._projectiles.clear();
    for (const fighter of this._fighters) fighter.despawn();

    // Leak check happens between teardown and rebuild: everything from the
    // previous round must be gone, and nothing from the new arena exists yet.
    this._arena.clear();
    this._physics.assertClean();
    // The dev overlay can request a specific arena (keys 1..0).
    const debugArenaId = this._round?._debugArenaId ?? null;
    const instance = debugArenaId ? this._arena.load(debugArenaId) : this._arena.loadNext();
    const weaponDef = this._weapons.nextRoundWeapon();

    instance.spawnPoints = instance.spawnPoints ?? {};
    for (const fighter of this._fighters) {
      const spawn = instance.spawnPoints[fighter.playerId] ?? { x: 300, y: 500 };
      fighter.spawn({
        playerId: fighter.playerId,
        x: spawn.x,
        y: spawn.y,
        facing: fighter.playerId === 1 ? 1 : -1,
        weaponDef,
      });
      this._weapons.equip(fighter, weaponDef.id);
      fighter.resetForRound();
    }
    this._effects.openShutterInstant();
    this._projectiles.setFighters(this._fighters);
    this.groundBodies = instance.groundBodies;
    this._destruction.registerBlocks(instance.blocks);
  }

  _installGlobalKeys() {
    if (!this.input?.keyboard) return;
    this.input.keyboard.addCapture(['KeyP', 'KeyM', 'Escape']);
    this.input.keyboard.on('keydown-P', () => {
      if (this._round.state === ROUND_STATE.COMBAT) this._hud.togglePause();
    });
    this.input.keyboard.on('keydown-M', () => this._hud.toggleMute());
    this.input.keyboard.on('keydown-ESC', () => {
      this._quitToMenu();
    });
  }

  /* ------------------------------------------------------------------ */
  /*  Update                                                            */
  /* ------------------------------------------------------------------ */

  update(time, delta) {
    if (!this._physics) return;
    const dt = Math.min(delta, 50);

    this._input.poll();
    this._effects.update(dt);
    this._physics.update(time, dt);
    this._pickups.update(dt);

    // Combat presentation events → HUD/banner hooks.
    const events = this._combat.drainEvents();
    for (const evt of events) {
      if (evt.kind === 'damage') {
        // Hit feedback is dispatched inside CombatManager; HUD reads live HP.
      }
    }

    this._hud.update(dt, this._fighters);

    // Weapons visuals update at render rate (weapon sprite follow + reload UI).
    for (const fighter of this._fighters) {
      if (!fighter.weapon) continue;
      fighter.weapon.update(dt, {
        fighter,
        aimAngle: fighter.aimAngle,
        crouch: fighter.crouching ? 1 : 0,
      });
    }
    // Props follow their bodies at render rate. Without this a rolling boulder
    // leaves its sprite behind; the body is authoritative.
    this._arena?.syncProps?.();

    this._banner?.update?.(dt);
    this._offScreen?.update(this._fighters);
    this._ghostKeycaps?.update(this._fighters, dt);
    this._devOverlay?.update(dt);
  }

  /* ------------------------------------------------------------------ */
  /*  Transitions                                                       */
  /* ------------------------------------------------------------------ */

  _goToResults(state) {
    // Shutters are already black at this point (BLACK_HOLD → MATCH_OVER).
    this._audio.play('win');
    matchState.decideWinner();
    this.scene.start(SCENE_KEYS.RESULTS, { state });
  }

  _quitToMenu() {
    this._audio.play('ui_back');
    this.scene.start(SCENE_KEYS.MENU);
  }

  /* ------------------------------------------------------------------ */
  /*  Teardown                                                          */
  /* ------------------------------------------------------------------ */

  _shutdown() {
    if (this._shutdownDone) return;
    this._shutdownDone = true;
    if (window.__PHYSICS_FIGHT__ === this) window.__PHYSICS_FIGHT__ = null;

    this._round?.destroy();
    this._projectiles?.destroy();
    this._weapons?.destroy();
    this._contact?.destroy();
    this._combat?.destroy();
    this._destruction?.destroy();
    this._arena?.destroy();
    this._pickups?.destroy();
    for (const fighter of this._fighters ?? []) fighter.destroy();
    this._fighters = [];
    this._hud?.destroy();
    this._banner?.destroy();
    this._effects?.destroy();
    this._offScreen?.destroy();
    this._ghostKeycaps?.destroy();
    this._devOverlay?.destroy();
    this._input?.destroy();
    this._physics?.destroy();
    this._staticLayers = [];
    this.tweens.killAll();
  }
}
