import Phaser from 'phaser';
import { DEPTH, PALETTE, WORLD } from '../config/theme.js';
import {
  COLLISION,
  COLLISION_MASKS,
  FIGHTER_PHYSICS,
  PHYSICS_CONFIG,
} from '../config/physicsConfig.js';
import { clamp } from '../utils/MathUtils.js';
import { resolveAimAngle, applyAimAssist } from '../utils/Angles.js';
import { AIM_CONFIG } from '../config/combatConfig.js';
import { Weapon } from './Weapon.js';
import { queryGround } from '../utils/GroundQuery.js';

/**
 * FIGHTER — 52x52 chamfered Matter body with a hand-written controller.
 *
 * Physics is 100% Matter: the controller only sets horizontal velocity and
 * applies jump/dash impulses. Knockback therefore composes with momentum
 * naturally and heavy hits throw the body instead of teleporting it.
 *
 * Feel guarantees:
 *   - variable-height jump (early release cuts upward velocity)
 *   - 95ms coyote time + 110ms jump buffer
 *   - dash with short cooldown, horizontal fade, and i-frames on the tail
 *   - aim: horizontal default, -35° up (airborne/aim-up), +40° down/crouch
 *   - ground shadow, breathing, blink, hurt flash via TintModes.FILL
 */
export class Fighter {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics, input, effects, audio, world }
    this.playerId = 1;
    this.body = null;
    this.sprite = null;
    this.shadow = null;
    this.weapon = null;

    this.maxHp = 100;
    this.hp = 100;
    this.eliminated = false;
    this.eliminatedTick = -1;
    this.killedBy = 0;
    this.isFighter = true;
    this.canAct = false;

    this.facing = 1;
    this.aimAngle = 0;
    /** Aim angle after the soft assist; weapons fire along this one. */
    this.aimAssistAngle = 0;
    /** Set by StatusManager while Overdrive is active (spec 3.7). */
    this.overdriveActive = false;
    this.aimUp = false;
    this.crouching = false;

    // ---- Controller state, counted in fixed STEPS (spec 2.5) ----
    /** @type {'GROUNDED'|'AIRBORNE'|'DASHING'|'TUMBLING'} */
    this.state = 'AIRBORNE';
    this.jumpBufferSteps = 0;
    this.coyoteSteps = 0;
    this.grounded = false;
    this.wasGrounded = false;
    this.jumpHeld = false;
    this.jumpConsumed = false;
    this.jumpStartTick = -1;

    this.dashStepsRemaining = 0;
    this.dashCooldownSteps = 0;
    this.dashDirX = 1;
    this.dashDirY = 0;
    this.dashActive = false;
    /** True when the dash cooldown has expired (HUD + body glow). */
    this.dashReady = true;
    this.dashStartedTick = -1;

    /** Tumble from a heavy knockback (spec 2.8). */
    this.tumbleSteps = 0;
    this.tumbleLockoutSteps = 0;
    /** Radians per step, sign from the hit direction; chunk 5 spins the sprite. */
    this.tumbleSpin = 0;
    this.stumbleSteps = 0;

    /** Material currently underfoot (spec 2.4). */
    this.groundMaterial = 'wood';
    this.groundProfile = null;
    this.groundBody = null;
    this.groundAngle = 0;
    this.slopeAccel = 0;
    /** Landing speed, exposed for chunk 5 squash and dust. */
    this.landingSpeed = 0;
    this.velocityX = 0;
    this.velocityY = 0;

    /** Knockback direction, used to seed tumbleSpin. */
    this._knockDirX = 0;

    this.invulnMs = 0;
    this.hurtFlashMs = 0;
    this.hitStunMs = 0;
    this.shieldTimerMs = 0;
    this.hasShield = false;
    this.burnTimerMs = 0;

    this.blinkTimer = 2000 + Math.random() * 2400;
    this.blinkMs = 0;
    this.breathePhase = Math.random() * Math.PI * 2;
    this.groundGraceMs = 0;
    this._koCause = 'hp';
    this._stateTexture = 'idle';
    this._squash = 0;
    this._bodyMeta = null;
    this._intent = null;
    this._prevY = 0;
    this._speedFxTimer = 0;
    this._dustTimer = 0;
    this._footstepTimer = 0;
    this._lastAimAngle = 0;
  }

  /** Create the (persistent) visual objects. Body is created per round. */
  init() {
    this.sprite = this.scene.add.sprite(0, 0, this.textureFor('idle'));
    this.sprite.setDepth(DEPTH.FIGHTERS);
    this.sprite.setOrigin(0.5, 0.5);
    this.sprite.setVisible(false);

    this.shadow = this.scene.add.image(0, 0, 'shadow_ellipse');
    this.shadow.setDepth(DEPTH.SHADOWS);
    this.shadow.setAlpha(0.7);
    this.shadow.setVisible(false);

    this.weapon = new Weapon(this.scene, 'weapon_handgun').init();
    this.weapon.setOwner(this);
    return this;
  }

  textureFor(state) {
    return `fighter_p${this.playerId}_${state}`;
  }

  setWeapon(def) {
    const map = {
      handgun: 'weapon_handgun',
      smg: 'weapon_smg',
      rocket_launcher: 'weapon_rocket',
    };
    const key = map[def?.id] ?? 'weapon_handgun';
    if (this.scene.textures.exists(key)) this.weapon?.setTexture(key);
  }

  /**
   * Build the Matter body for a new round.
   * Spawn positions come from the arena definition; a tiny random X jitter
   * prevents perfectly stacked spawns from interpenetrating.
   */
  spawn({ playerId, x, y, facing = 1, weaponDef = null }) {
    this.playerId = playerId;
    this.facing = facing;
    this.maxHp = 100;
    this.hp = 100;
    this.eliminated = false;
    this.eliminatedTick = -1;
    this.killedBy = 0;
    this.canAct = false;
    this.aimUp = false;
    this.crouching = false;
    this.jumpBufferSteps = 0;
    this.coyoteSteps = 0;
    this.state = 'AIRBORNE';
    this.tumbleSteps = 0;
    this.tumbleLockoutSteps = 0;
    this.tumbleSpin = 0;
    this.stumbleSteps = 0;
    this.groundMaterial = 'wood';
    this.groundProfile = null;
    this.groundBody = null;
    this.groundAngle = 0;
    this.slopeAccel = 0;
    this.landingSpeed = 0;
    this.dashReady = true;
    this.velocityX = 0;
    this.velocityY = 0;
    this.grounded = false;
    this.wasGrounded = false;
    this.jumpHeld = false;
    this.jumpConsumed = false;
    this.dashStepsRemaining = 0;
    this.dashCooldownSteps = 0;
    this.dashActive = false;
    this._dashExitPending = false;
    this.invulnMs = 0;
    this.hurtFlashMs = 0;
    this.hitStunMs = 0;
    this.shieldTimerMs = 0;
    this.hasShield = false;
    this.burnTimerMs = 0;
    this._koCause = 'hp';
    this._squash = 0;
    if (weaponDef) this.setWeapon(weaponDef);

    const half = FIGHTER_PHYSICS.WIDTH / 2;
    const body = this.scene.matter.add.rectangle(x, y, FIGHTER_PHYSICS.WIDTH, FIGHTER_PHYSICS.HEIGHT, {
      label: `fighter_${playerId}`,
      chamfer: { radius: FIGHTER_PHYSICS.CHAMFER },
      friction: FIGHTER_PHYSICS.FRICTION,
      frictionStatic: FIGHTER_PHYSICS.FRICTION_STATIC,
      frictionAir: FIGHTER_PHYSICS.FRICTION_AIR,
      restitution: FIGHTER_PHYSICS.RESTITUTION,
      // Spec 2.9: fighter mass is exactly 10, never derived from area x density.
      mass: FIGHTER_PHYSICS.MASS,
      // Fighters never tip over: they are upright characters, not debris.
      // Knockback expresses through translation + angular wobble on the sprite.
      inertia: Infinity,
      sleepThreshold: PHYSICS_CONFIG.SLEEP_THRESHOLD,
      collisionFilter: {
        category: COLLISION.FIGHTER,
        mask: COLLISION_MASKS.FIGHTER,
        group: 0,
      },
    });
    body.ffKind = 'fighter';
    body.ffPlayer = playerId;
    // Tag both aliases: projectile/combat code resolves ownership by ffPlayer.
    body.ffOwner = playerId;
    body.gameObject = null;
    this.body = body;
    this.scene.matter.body.setInertia(body, Infinity);
    this.scene.matter.body.setPosition(body, { x, y });
    this.$.physics.addBody(body, { kind: 'fighter' });
    this._bodyMeta = { startedAt: this.scene.time.now };
    this._prevY = y;

    this.sprite.setTexture(this.textureFor('idle'));
    this.sprite.setPosition(x, y);
    this.sprite.setRotation(0);
    this.sprite.setScale(1);
    this.sprite.setAlpha(1);
    this.sprite.clearTint();
    this.sprite.setVisible(true);
    this.shadow.setVisible(true);
    this.weapon?.setVisible(true);
    this._stateTexture = 'idle';
    void half;
    return this;
  }

  /* ------------------------------------------------------------------ */
  /*  Per-tick controller                                                */
  /* ------------------------------------------------------------------ */

  /**
   * Fixed-tick update. Called by ArenaScene from PhysicsManager.onStep, so the
   * controller runs exactly 60 times per second right before the solver.
   */
  /**
   * One fixed 60 Hz step of fighter control (spec 2.5 - 2.8).
   *
   * Timing is counted in STEPS, never milliseconds, so the result is identical
   * at 30, 60 and 144 FPS (acceptance test 4).
   *
   * Order: timers -> ground probe -> jump buffer -> dash -> horizontal velocity
   * -> jump/cut -> gravity modifiers -> clamp. Vertical velocity is only ever
   * changed by jump, dash and this method's gravity modifiers; the controller
   * never teleports the body.
   */
  updateTick(tick, dt) {
    if (!this.body) return;
    const intent = this.$.input.getIntent(this.playerId);
    this._intent = intent;
    const P = FIGHTER_PHYSICS;

    // ---- Step timers -------------------------------------------------
    this.dashCooldownSteps = Math.max(0, this.dashCooldownSteps - 1);
    this.jumpBufferSteps = Math.max(0, this.jumpBufferSteps - 1);
    this.coyoteSteps = Math.max(0, this.coyoteSteps - 1);
    this.tumbleLockoutSteps = Math.max(0, this.tumbleLockoutSteps - 1);
    if (this.tumbleSteps > 0) this.tumbleSteps -= 1;
    if (this.stumbleSteps > 0) this.stumbleSteps -= 1;
    this.dashReady = this.dashCooldownSteps <= 0;

    // Wall-clock timers stay in ms: they are presentation, not movement.
    this.hitStunMs = Math.max(0, this.hitStunMs - dt);
    this.invulnMs = Math.max(0, this.invulnMs - dt);
    this.hurtFlashMs = Math.max(0, this.hurtFlashMs - dt);
    this.shieldTimerMs = Math.max(0, this.shieldTimerMs - dt);
    this.hasShield = this.shieldTimerMs > 0;

    const body = this.body;
    // A fighter is never allowed to sleep: it is always under player control.
    this._wake();
    const v = body.velocity;

    // ---- Ground probe: material + slope + normal validation ----------
    this.wasGrounded = this.grounded;
    const ground = this._probeGround(tick);
    this.grounded = ground.grounded;
    this.groundMaterial = ground.material;
    this.groundProfile = ground.profile;
    this.groundBody = ground.body;
    this.groundAngle = ground.angle;
    this.slopeAccel = ground.slopeAccel;

    if (this.grounded) {
      // Coyote time: refreshed every step we are actually on the floor.
      this.coyoteSteps = P.COYOTE_STEPS;
      if (!this.wasGrounded) this._onLand(v);
    }

    // Expose movement state for the visual body (chunk 5) and HUD.
    if (this.eliminated) this.state = 'AIRBORNE';
    else if (this.tumbleSteps > 0) this.state = 'TUMBLING';
    else if (this.dashStepsRemaining > 0) this.state = 'DASHING';
    else if (this.grounded) this.state = 'GROUNDED';
    else this.state = 'AIRBORNE';

    this.velocityX = v.x;
    this.velocityY = v.y;

    if (!this.canAct || this.eliminated) {
      this._syncVisuals(dt);
      return;
    }

    // ---- Jump buffering ---------------------------------------------
    if (intent.jumpPressed) this.jumpBufferSteps = P.JUMP_BUFFER_STEPS;

    // ---- Dash --------------------------------------------------------
    /**
     * The dash starts on the press tick and that tick COUNTS as step 1 of 9.
     * `_startDash` writes the first step's velocity; `_updateDash` then handles
     * the remaining eight. Decrementing on the press tick as well would apply
     * dash velocity for only eight steps (120 px instead of 135).
     */
    const wantsDash = intent.dashPressed && this.dashCooldownSteps <= 0 && !this.dashActive;
    if (wantsDash) {
      this._startDash(intent, tick);
    } else if (this.dashActive) {
      this._updateDash(v, P, intent);
    } else if (this.jetActive) {
      /**
       * Jet Arrow flight (spec 3.5). The rider is a projectile, not a runner:
       * gravity is suspended and normal movement is REPLACED — not merely
       * scaled. Letting `_applyHorizontal` run here decelerated the 21 px/step
       * launch to a crawl in three steps, because it treats the rider as
       * standing still on the ground it just left.
       *
       * The system owns the launch velocity; this only applies the 20%
       * steering allowance so the rider can nudge the line.
       */
      this._updateJetFlight(intent, v, P);
    } else {
      this._applyHorizontal(intent, v, P);
    }

    // ---- Jump / variable height -------------------------------------
    const canJump =
      this.coyoteSteps > 0 &&
      this.jumpBufferSteps > 0 &&
      !this.dashActive &&
      this.tumbleSteps <= 0;

    if (canJump) {
      this._setVelocity(v.x, P.JUMP_VELOCITY);
      this.jumpBufferSteps = 0;
      this.coyoteSteps = 0;
      this.grounded = false;
      this.jumpConsumed = true;
      this.jumpStartTick = tick;
      this._squash = -0.18;
      this.$.audio.play('jump');
      this.$.effects.debrisPuff(this.x, this.y + 20, 'fx_smoke', 3);
    }

    // Jump cut: releasing early clamps upward velocity for a ~1 tile hop.
    if (this.jumpConsumed && !intent.jumpHeld && v.y < P.JUMP_CUT_VELOCITY) {
      this._setVelocity(v.x, P.JUMP_CUT_VELOCITY);
      this.jumpConsumed = false;
    }
    if (v.y >= 0) this.jumpConsumed = false;

    // ---- Ledge forgiveness (spec 2.6) --------------------------------
    // Jumping at a lip whose top is a few px above the feet: nudge up onto it
    // instead of bonking the corner and falling back down.
    this._applyLedgeForgiveness(P);

    // ---- Gravity modifiers: fall weight + apex hang + tumble ---------
    this._applyGravityModifiers(v, intent, P);

    // ---- Slope -------------------------------------------------------
    // Spec 2.4: standing still on a slope means sliding.
    if (this.grounded && Math.abs(this.slopeAccel) > 0.001 && !this.dashActive) {
      this._setVelocity(v.x + this.slopeAccel, v.y);
    }

    // ---- Crouch / aim (spec 3.3) -------------------------------------
    // Keyboard aiming only: down while grounded is 40 degrees into the floor,
    // down while airborne is straight down unless the player is steering.
    this.crouching = intent.aimDown && this.grounded;
    this.aimUp = false;
    this.aimAngle = resolveAimAngle({
      facing: this.facing,
      aimDown: !!intent.aimDown,
      crouching: this.crouching,
      airborne: !this.grounded,
      moveX: intent.moveX ?? 0,
    });
    this.aimDirection = { x: Math.cos(this.aimAngle), y: Math.sin(this.aimAngle) };

    // ---- Soft aim assist (spec 3.3) ----------------------------------
    // Straight-line weapons only, vertical correction only, at most 10 deg.
    this.aimAssistAngle = this.aimAngle;
    const weaponBehavior = this.weaponState?.def?.behavior;
    if (
      weaponBehavior
      && AIM_CONFIG.AIM_ASSIST_BEHAVIORS.includes(weaponBehavior)
      && this.aimDownEnabled !== false
    ) {
      const foe = this.$.world?._fighters?.find((f) => f !== this && !f.eliminated) ?? null;
      if (foe) {
        const mx = this.x + Math.cos(this.aimAngle) * AIM_CONFIG.MUZZLE_DISTANCE_PX;
        const my = this.y + Math.sin(this.aimAngle) * AIM_CONFIG.MUZZLE_DISTANCE_PX;
        this.aimAssistAngle = applyAimAssist({
          angle: this.aimAngle,
          muzzle: { x: mx, y: my },
          target: { x: foe.x, y: foe.y },
          facing: this.facing,
        });
      }
    }

    // ---- Facing ------------------------------------------------------
    if (intent.moveX !== 0 && !this.dashActive) this.facing = intent.moveX;

    // ---- Terminal fall speed ----------------------------------------
    if (v.y > P.MAX_FALL_SPEED) {
      this._setVelocity(v.x, P.MAX_FALL_SPEED);
    }

    // ---- Footstep dust ----------------------------------------------
    if (this.grounded && Math.abs(v.x) > 2.4) {
      this._footstepTimer -= dt;
      if (this._footstepTimer <= 0) {
        this._footstepTimer = 150;
        this.$.effects.debrisPuff(this.x, this.y + 24, 'fx_smoke', 1);
      }
    }

    this._syncVisuals(dt);
  }

  /**
   * Jet Arrow steering (spec 3.5). Gravity is suspended and the rider keeps
   * flying along the launch line; steering is limited to a 20% allowance so the
   * shot is committed but not rigid.
   */
  _updateJetFlight(intent, v, P) {
    const steer = P.JET_STEER_SCALE ?? 0.2;
    const nudge = P.JET_STEER_ACCEL ?? 0.12;
    let vx = v.x;
    let vy = v.y;
    if (intent.moveX) vx += intent.moveX * nudge * steer * 5;
    if (intent.moveY) vy += (intent.moveY < 0 ? -1 : 1) * nudge * steer * 5;
    // Keep the flight direction dominant: cap the perpendicular drift.
    const speed = Math.hypot(vx, vy);
    const maxSpeed = P.JET_MAX_SPEED ?? 24;
    if (speed > maxSpeed) {
      vx = (vx / speed) * maxSpeed;
      vy = (vy / speed) * maxSpeed;
    }
    this._setVelocity(vx, vy);
  }

  /**
   * Horizontal acceleration/deceleration, scaled by the material underfoot.
   *
   * Wood is the baseline. Ice multiplies run acceleration by 0.55 and stopping
   * by 0.12, which is what produces the 4-tile slide. Snow caps top speed at
   * 0.85. The body itself has zero friction, so ALL ground feel comes from here.
   */
  _applyHorizontal(intent, v, P) {
    const body = this.body;
    const profile = this.groundProfile;
    const moveX = intent.moveX;

    // Material multipliers (spec 2.4). Airborne uses neutral multipliers.
    const runMult = this.grounded ? (profile?.runAccel ?? 1) : 1;
    const stopMult = this.grounded ? (profile?.stopDecel ?? 1) : 1;
    const speedMult = this.grounded ? (profile?.maxSpeed ?? 1) : 1;

    const crouchMult = this.crouching ? P.CROUCH_SCALE : 1;
    const tumbleMult = this.tumbleSteps > 0 ? P.TUMBLE_AIR_ACCEL_MULT : 1;
    const stumbleMult = this.stumbleSteps > 0 ? P.STUMBLE_ACCEL_MULT : 1;

    /**
     * KNOCKBACK OVERRIDE (spec 2.8).
     *
     * While a launch is still faster than the fighter can run, forward input
     * steers but never clamps. Silently clamping an 11 px/step launch to the
     * 5.2 px/step run speed on the next step would delete the knockback the
     * player just suffered, and would make DI meaningless.
     *
     * Control returns to normal once the launch decays below run speed, which
     * is what bounds total control-loss time.
     */
    const carryingLaunch = Math.abs(v.x) > P.MAX_RUN_SPEED * speedMult * crouchMult;
    if (carryingLaunch) {
      if (moveX !== 0) {
        // Weak steering authority while launched; never enough to cancel it.
        const steer = (this.grounded ? P.GROUND_ACCEL : P.AIR_ACCEL) * 0.35;
        this._setVelocity(v.x + moveX * steer, v.y);
      } else if (this.grounded) {
        // Ground friction still bleeds it off, just not at decel speed.
        this._setVelocity(v.x * 0.985, v.y);
      } else {
        this._setVelocity(v.x * P.AIR_DRAG, v.y);
      }
      return;
    }

    const maxSpeed = P.MAX_RUN_SPEED * speedMult * crouchMult;

    if (moveX !== 0) {
      // Turnaround is sharper than starting from rest.
      const reversing = Math.sign(v.x) !== 0 && Math.sign(v.x) !== Math.sign(moveX);
      const baseAccel = this.grounded
        ? (reversing ? P.TURN_ACCEL : P.GROUND_ACCEL) * runMult
        : P.AIR_ACCEL * tumbleMult;

      const accel = baseAccel * crouchMult * stumbleMult;
      const next = clamp(v.x + moveX * accel, -maxSpeed, maxSpeed);
      this._setVelocity(next, v.y);
      return;
    }

    // No input: decelerate on the ground, preserve momentum in the air.
    if (this.grounded) {
      const decel = P.GROUND_DECEL * stopMult * stumbleMult;
      let nx = v.x;
      if (Math.abs(nx) <= decel) nx = 0;
      else nx -= Math.sign(nx) * decel;
      this._setVelocity(nx, v.y);
    } else {
      this._setVelocity(v.x * P.AIR_DRAG, v.y);
    }
  }

  /** Begin a dash: eight-way from held keys, facing if none (spec 2.7). */
  _startDash(intent, tick) {
    const P = FIGHTER_PHYSICS;
    let dx = intent.moveX ?? 0;
    let dy = intent.moveY ?? 0;

    // 8-way: snap the raw input onto the nearest of the eight directions.
    if (P.DASH_AIM_SNAP && (dx !== 0 || dy !== 0)) {
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      // Collapse to a valid 8-way vector (diagonals are equal-length).
      dx = ax > 0 ? Math.sign(dx) : 0;
      dy = ay > 0 ? Math.sign(dy) : 0;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
    } else if (dx === 0 && dy === 0) {
      dx = this.facing;
      dy = 0;
    }

    const body = this.body;
    this.dashDirX = dx;
    this.dashDirY = dy;
    this.dashStepsRemaining = P.DASH_STEPS;
    this.dashActive = true;
    this._dashExitPending = false;
    this.dashStartedTick = tick;
    /**
     * Cooldown starts when the dash ENDS (spec 2.7), so it is set on the exit
     * step, not here. Starting it now would make a dash available 9 steps early.
     */
    this.dashCooldownSteps = 0;
    this.dashReady = false;
    if (dx !== 0) this.facing = Math.sign(dx);

    // Dash cancels a tumble (spec 2.8) and suspends gravity (spec 2.7).
    this.tumbleSteps = 0;
    this.tumbleSpin = 0;
    this.stumbleSteps = 0;
    // Active state is recomputed next tick; keep it truthful in the meantime.
    this.state = 'DASHING';
    this._setVelocity(dx * P.DASH_SPEED, dy * P.DASH_SPEED);

    this._squash = 0.22;
    this.$.audio.play('dash');
    this.$.effects.debrisPuff(this.x - dx * 14, this.y + 16, 'fx_smoke', 5);
    this.$.effects.shake(0.8);
    this.$.events?.emit?.('fighter:dashStarted', {
      playerId: this.playerId,
      dirX: dx,
      dirY: dy,
      x: this.x,
      y: this.y,
    });
  }

  /**
   * Hold dash velocity for exactly DASH_STEPS steps (15 x 9 = 135 px), then hand
   * back 55% of that speed capped at 8 px/step on the following step.
   *
   * The exit step is part of the dash (dashActive stays true) so the movement
   * controller cannot immediately overwrite the exit momentum with air drag.
   */
  _updateDash(v, P, intent) {
    const body = this.body;

    if (this.dashStepsRemaining > 0) {
      // Constant velocity: gravity is suspended for the whole dash.
      this._setVelocity(this.dashDirX * P.DASH_SPEED, this.dashDirY * P.DASH_SPEED);
      this.dashStepsRemaining -= 1;
      if (this.dashStepsRemaining === 0) this._dashExitPending = true;
      return;
    }

    // Exit step: keep a fraction of the speed, then hand control back.
    const exitSpeed = Math.min(P.DASH_SPEED * P.DASH_EXIT_MULT, P.DASH_EXIT_CAP);
    this._setVelocity(this.dashDirX * exitSpeed, this.dashDirY * exitSpeed);
    this.dashActive = false;
    this._dashExitPending = false;
    // 1.6s (96 steps) from the end of the dash.
    // Overdrive shortens the dash cooldown to 0.55 s (spec 3.7).
    this.dashCooldownSteps = this.overdriveActive
      ? Math.min(P.DASH_COOLDOWN_STEPS, 33)
      : P.DASH_COOLDOWN_STEPS;
    void intent;
  }

  /**
   * Corner correction + ledge forgiveness (spec 2.6).
   *
   * Two related 6 px mercies that stop a jump from failing for reasons the
   * player cannot see:
   *
   *   CORNER CORRECTION  Rising with the head clipped into a tile corner by up
   *                      to 6 px: slide sideways so the fighter clears it
   *                      instead of stopping dead.
   *
   *   LEDGE FORGIVENESS  Falling with the feet within 6 px of a ledge top:
   *                      snap up onto it rather than slipping past the edge.
   *
   * Both are position nudges of at most 6 px, which is under a body-width and
   * cannot be used to teleport through anything.
   */
  _applyLedgeForgiveness(P) {
    const body = this.body;
    if (!body || this.dashActive) return;
    const v = body.velocity;

    // --- Corner correction while rising into a ceiling corner ---
    if (v.y < -0.5) {
      const headY = body.position.y - P.HEIGHT / 2;
      const probeX = body.position.x + this.facing * (P.WIDTH / 2 + 1);
      // Is there a solid face just above the head on the leading side?
      const blocker = this._solidAt(probeX, headY, P.CORNER_CORRECTION_PX);
      if (blocker) {
        // Nudge AWAY from the face, along x, and keep the vertical motion.
        const away = this.facing * -0.9;
        this.scene.matter.body.setPosition(body, {
          x: body.position.x + away,
          y: body.position.y,
        });
        this._setVelocity(v.x + away * 0.5, v.y);
      }
      return;
    }

    // --- Ledge forgiveness while falling near a lip ---
    if (v.y > 0 && !this.grounded) {
      const footY = body.position.y + P.HEIGHT / 2;
      const aheadX = body.position.x + this.facing * (P.WIDTH / 2 + 2);
      const surfaceY = this._surfaceTopNear(aheadX, footY, P.LEDGE_FORGIVENESS_PX);
      if (surfaceY !== null) {
        this.scene.matter.body.setPosition(body, {
          x: body.position.x + this.facing * 1.5,
          y: surfaceY - P.HEIGHT / 2 - 0.5,
        });
        this._setVelocity(v.x, 0);
      }
    }
  }

  /** Static terrain occupying a small box, or null. */
  _solidAt(x, y, tolerance) {
    const world = this.$.world;
    const bodies = [...(world.groundBodies ?? []), ...(world.standableBodies ?? [])];
    for (const other of bodies) {
      const bx = other.bounds;
      if (x < bx.min.x - tolerance || x > bx.max.x + tolerance) continue;
      if (y < bx.min.y - tolerance || y > bx.max.y + tolerance) continue;
      return other;
    }
    return null;
  }

  /**
   * Top surface y of terrain whose top edge is within `tolerance` px below the
   * feet at the probe column, or null.
   */
  _surfaceTopNear(x, footY, tolerance) {
    const bodies = this.$.groundBodies ?? [];
    let best = null;
    for (const other of bodies) {
      const bx = other.bounds;
      if (x < bx.min.x || x > bx.max.x) continue;
      const top = bx.min.y;
      // Only a surface at or just below the feet counts.
      if (top >= footY - tolerance && top <= footY + tolerance) {
        if (best === null || top < best) best = top;
      }
    }
    return best;
  }

  /**
   * Weighted falls, apex hang and tumble hold (spec 2.5).
   *
   * Vertical velocity is nudged rather than set, so jump arcs and knockback
   * both stay physical.
   */
  _applyGravityModifiers(v, intent, P) {
    const body = this.body;

    // Dash and a Jet Arrow flight both suspend gravity entirely (spec 2.7, 3.5).
    if (this.dashActive || this.jetActive) return;

    const gravity = P.SLOPE_GRAVITY; // 0.55 px/step^2

    // Terminal velocity: only ever clamps a FALLING body.
    if (v.y >= P.MAX_FALL_SPEED) {
      this._setVelocity(v.x, P.MAX_FALL_SPEED);
      return;
    }

    if (this.grounded) return;

    /**
     * Gravity modifiers. Matter already applied `gravity` this step, so these
     * adjust the delta: apex hang subtracts, weighted fall adds.
     *
     * Apex hang only while RISING slowly with jump held (spec 2.5): it must not
     * slow a fall, or the arc gets floaty on the way down.
     */
    const nearApex = v.y < 0 && Math.abs(v.y) < P.APEX_VELOCITY_WINDOW && intent.jumpHeld;
    if (nearApex) {
      this._setVelocity(v.x, v.y + gravity * (P.APEX_GRAVITY_MULT - 1));
      return;
    }

    // Fall gravity: heavier once descending.
    if (v.y > 0) {
      this._setVelocity(v.x, v.y + gravity * (P.FALL_GRAVITY_MULT - 1));
    }

    // Tumble spin decays; exposed for the visual body (chunk 5).
    if (this.tumbleSteps > 0) this.tumbleSpin *= 0.985;
    else this.tumbleSpin = 0;
  }

  /**
   * Ground detection + material classification (spec 2.4 / 2.6).
   *
   * Uses a three-point foot probe so narrow ledges are caught and seams do not
   * drop a fighter through. Returns the full GroundInfo record: material,
   * slope angle, contact normal and whether the surface is dynamic.
   *
   * Standing on a crate/plank/piano counts as grounded, and that body's velocity
   * is inherited below.
   */
  _probeGround(tick) {
    this._groundTick = tick;
    if (!this.body) {
      return {
        grounded: false,
        body: null,
        material: 'wood',
        profile: null,
        angle: 0,
        normalX: 0,
        normalY: -1,
        slopeAccel: 0,
        dynamic: false,
      };
    }

    /**
     * `this.$` is the dependency bundle `{ physics, input, effects, audio,
     * world }`, so the ground lists hang off `$.world`. They stay empty
     * unless the scene publishes them — which is why every fighter used to be
     * permanently AIRBORNE: no ground deceleration, no jump, and recoil that
     * slid across the arena.
     */
    const world = this.$.world;
    const candidates = [
      ...(world.groundBodies ?? []),
      ...(world.standableBodies ?? []),
    ];

    const info = queryGround(this.scene, this.$.physics, this.body, candidates, {
      halfWidth: FIGHTER_PHYSICS.WIDTH / 2,
      halfHeight: FIGHTER_PHYSICS.HEIGHT / 2,
      probe: FIGHTER_PHYSICS.FOOT_PROBE_PX,
    });

    // Standing on a moving body inherits its velocity (spec 2.6), so a fighter
    // on a sliding plank rides it instead of being dragged off.
    if (info.grounded && info.dynamic && info.body) {
      const bodyVel = info.body.velocity;
      if (bodyVel && Math.abs(bodyVel.x) > 0.01) {
        const v = this.body.velocity;
            this._setVelocity(v.x + bodyVel.x * 0.35, v.y);
      }
    }

    return info;
  }


  _onLand(velocity) {
    if (velocity.y > 7) {
      this.$.audio.play('land');
      this.$.effects.debrisPuff(this.x, this.y + 24, 'fx_smoke', 4);
      this._squash = clamp(velocity.y * 0.035, 0.1, 0.3);
      this.$.effects.shake(0.5);
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Damage reactions                                                  */
  /* ------------------------------------------------------------------ */

  /**
   * Write velocity to the Matter body, waking it first.
   *
   * Matter skips integration for sleeping bodies, and `Body.setVelocity` does
   * not wake them. Without this a fighter that settled for SLEEP_THRESHOLD steps
   * would ignore the controller entirely: velocity is written, nothing moves.
   */
  _setVelocity(x, y) {
    if (!this.body) return;
    this._wake();
    this.scene.matter.body.setVelocity(this.body, { x, y });
  }

  /**
   * Wake a sleeping fighter body.
   *
   * Matter marks a body asleep after SLEEP_THRESHOLD steps of near-zero motion
   * and then stops integrating it entirely — no gravity, no collision response.
   * A fighter is an active agent, so it must never stay asleep: without this a
   * standing fighter ignores every input and the ground probe stops hitting.
   *
   * Props and debris DO sleep; that is the point of the 45-step threshold.
   */
  _wake() {
    const body = this.body;
    if (!body?.isSleeping) return;
    this.scene.matter.sleeping?.set?.(body, false);
    // Fallback for builds where the sleeping module is not reachable.
    if (body.isSleeping) {
      body.isSleeping = false;
      body.sleepCounter = 0;
    }
  }

  /** Called by CombatManager after maths — applies knockback + feedback. */
  applyHitReaction({
    damage = 0,
    knockbackX = 0,
    knockbackY = 0,
    hitPoint = null,
    type = 'generic',
    attackerId = 0,
    isSelfDamage = false,
    /** Result of CombatManager.composeKnockback — already HP-scaled + DI'd. */
    launch = null,
  } = {}) {
    if (!this.body || this.eliminated) return;
    void hitPoint;
    void attackerId;
    if (this.invulnMs > 0 && !isSelfDamage) return;

    const body = this.body;

    if (launch) {
      // Velocity was composed by CombatManager against this fighter's pre-hit
      // momentum, so it is applied, not added (spec 2.8 rule 3).
      this._setVelocity(launch.x, launch.y);
      this._applyLaunchState(launch);
    } else {
      // Legacy direct knockback (explosions, self-damage, weapon recoil paths).
      const knockScale = 1 / Math.max(0.4, body.mass * 12);
      const kx = knockbackX * knockScale;
      const ky = knockbackY * knockScale * 0.6;
      this._setVelocity(body.velocity.x + kx, body.velocity.y + ky);
      this._applyLaunchState({
        magnitude: Math.hypot(kx, ky),
        tumble: false,
        stumble: false,
      });
    }
    if (!isSelfDamage) {
      // Tiny angular wobble for readability (inertia is Infinity, so this is
      // visual-only; it never tips the collider).
      this._squash = Math.min(0.32, 0.1 + damage * 0.006);
      this.hurtFlashMs = type === 'explosion' ? 180 : 110;
      this.hitStunMs = type === 'explosion' ? 190 : 90;
      this._applyHurtTint();
    }
  }

  /**
   * Enter TUMBLING or STUMBLE from a launch (spec 2.8).
   *
   * Tumble lasts min(600ms, magnitude*40ms) and a new tumble cannot begin until
   * 300ms after the previous one ended. That lockout is what stops a rapid
   * multi-hit from keeping a fighter permanently helpless.
   */
  _applyLaunchState(launch) {
    const P = FIGHTER_PHYSICS;
    /**
     * The lockout prevents a NEW tumble starting within 300 ms of the last one
     * ending (spec 2.8). It must not suppress the launch velocity — that is
     * applied by the caller and is purely physical.
     */
    const canTumble = !(this.tumbleLockoutSteps > 0 && this.tumbleSteps <= 0);

    if (launch.tumble && canTumble) {
      const steps = Math.min(P.TUMBLE_MAX_STEPS, Math.round(launch.magnitude * (P.TUMBLE_MS_PER_UNIT / (1000 / 60))));
      this.tumbleSteps = Math.max(this.tumbleSteps, steps);
      this.tumbleLockoutSteps = steps + P.TUMBLE_LOCKOUT_STEPS;
      // Spin direction follows the launch; the visual body reads this.
      this.tumbleSpin = (this._knockDirX || 1) * 0.22;
      this.state = 'TUMBLING';
      this.stumbleSteps = 0;
    } else if (launch.stumble && canTumble) {
      this.stumbleSteps = P.STUMBLE_STEPS;
      if (this.tumbleSteps <= 0) this.state = 'GROUNDED';
    }
  }

  _applyHurtTint() {
    if (!this.sprite) return;
    // Phaser 4 tint mode FILL gives a clean white damage flash that respects
    // the texture alpha (replaces v3's preFX/ColorMatrix hacks).
    this.sprite.setTint(0xffffff);
    this.sprite.setTintMode(Phaser.TintModes.FILL);
  }

  _clearTint() {
    this.sprite.clearTint();
  }

  /** Applied by weapons: small opposite impulse to the shooter. */
  /**
   * Recoil kick. Spec 3.4 wants "a full magazine pushes the shooter back about
   * one tile", which is a CAP, not a sum: 28 shots of 0.35 accumulated to
   * three tiles and kept going. The cap is per-shot scale independent so
   * weapons can tune their own limit.
   */
  applyRecoil(recoil = { x: 0, y: 0 }, cap = null) {
    if (!this.body || this.eliminated) return;
    const body = this.body;
    let vx = body.velocity.x + recoil.x;
    let vy = body.velocity.y + recoil.y;
    if (cap) {
      const max = FIGHTER_PHYSICS.RECOIL_MAX_SPEED ?? cap;
      const limit = Math.min(cap, max);
      if (vx < -limit) vx = -limit;
      if (vx > limit) vx = limit;
      if (vy < -limit * 1.6) vy = -limit * 1.6;
    }
    this._setVelocity(vx, vy);
  }

  /** KO presentation: X-eyes, ragdoll tumble, directional impulse. */
  playKO({ cause = 'hp', direction = 1, hitPoint = null, knockbackX = 0, knockbackY = 0 }) {
    void hitPoint;
    void knockbackX;
    void knockbackY;
    this._koCause = cause;
    this.canAct = false;
    this.jumpConsumed = false;
    this.hp = 0;
    this.hurtFlashMs = 0;
    this._stateTexture = 'ko';
    this.sprite?.setTexture(this.textureFor('ko'));
    this._clearTint();
    this.weapon?.setVisible(false);

    if (cause === 'void') {
      this.sprite?.setVisible(false);
      this.shadow?.setVisible(false);
      return;
    }

    if (this.body) {
      // Tumble: allow rotation for the ragdoll beat, then it's over anyway.
      const impulseX = direction * 7.5;
      const impulseY = -8.5;
      this.scene.matter.body.setVelocity(this.body, {
        x: this.body.velocity.x * 0.4 + impulseX,
        y: Math.min(this.body.velocity.y, 0) + impulseY,
      });
      this.scene.matter.body.setAngularVelocity?.(
        this.body,
        direction * 0.16,
      );
    }
  }

  /** True when the centre of mass has crossed the void plane. */
  isBelowKillPlane() {
    // Must read the shared constant: a hardcoded copy silently desynced from
    // WORLD.KILL_Y and eliminated fighters 60px above the real kill plane.
    return !!this.body && this.body.position.y >= WORLD.KILL_Y;
  }

  /* ------------------------------------------------------------------ */
  /*  Visuals                                                           */
  /* ------------------------------------------------------------------ */

  get x() {
    return this.body?.position.x ?? this.sprite?.x ?? 0;
  }

  get y() {
    return this.body?.position.y ?? this.sprite?.y ?? 0;
  }

  _syncVisuals(dt) {
    if (!this.body || !this.sprite) return;
    const { x, y } = this.body.position;
    this._prevY = y;

    // Breathing + blink animation clocks.
    this.breathePhase += dt * 0.0034;
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      this.blinkMs = 120;
      this.blinkTimer = 2200 + Math.random() * 2600;
    }
    if (this.blinkMs > 0) this.blinkMs -= dt;

    // Choose texture state.
    let state = 'idle';
    if (this.eliminated) state = 'ko';
    else if (this.hitStunMs > 0) state = 'hurt';
    else if (!this.grounded) state = this.body.velocity.y < 0 ? 'jump' : 'fall';
    else if (this.crouching) state = 'crouch';
    else if (Math.abs(this.body.velocity.x) > 0.35) {
      state = Math.floor(this.breathePhase * 6) % 2 === 0 ? 'idle' : 'breathe';
    } else {
      state = Math.floor(this.breathePhase * 2.4) % 2 === 0 ? 'idle' : 'breathe';
    }
    if (state !== this._stateTexture) {
      this._stateTexture = state;
      if (this.scene.textures.exists(this.textureFor(state))) {
        this.sprite.setTexture(this.textureFor(state));
      }
    }

    // Hurt flash fade.
    if (this.hurtFlashMs > 0) {
      const t = clamp(this.hurtFlashMs / 140, 0, 1);
      this.sprite.setAlpha(0.75 + 0.25 * (1 - t));
    } else if (this.sprite.tintFill) {
      this._clearTint();
      this.sprite.setAlpha(1);
    } else {
      this.sprite.setAlpha(1);
    }

    // Squash/stretch eases back to neutral.
    this._squash += (0 - this._squash) * Math.min(1, dt * 0.012);
    const sx = 1 + this._squash;
    const sy = 1 - this._squash * 0.8;
    this.sprite.setScale(sx, sy);
    this.sprite.setPosition(x, y);

    // Flip to face direction (textures are symmetric, so this is subtle).
    this.sprite.setFlipX(this.facing < 0 && false);

    // Inertia is Infinity, so the body angle never changes; a small wobble on
    // the sprite sells the impact without tipping the collider.
    const lean = clamp(this.body.velocity.x * 0.012, -0.1, 0.1);
    if (this.eliminated && this.body) {
      this.sprite.setRotation(this.sprite.rotation + this.body.angularVelocity * 0.6);
    } else {
      this.sprite.setRotation(lean);
    }

    // Clamp the sprite inside the kill plane visually.
    if (y > 760) this.sprite.setAlpha(clamp(1 - (y - 760) / 40, 0, 1));

    // Ground shadow: projects onto the nearest surface by depth estimate.
    const shadowY = this._shadowY();
    const dist = clamp((shadowY - y) / 220, 0, 1);
    this.shadow.setPosition(x, shadowY);
    this.shadow.setScale(0.9 - dist * 0.35, 0.7 - dist * 0.2);
    this.shadow.setAlpha(0.55 * (1 - dist * 0.7));

    // Weapon presentation.
    this.weapon?.update(dt, {
      fighter: this,
      aimAngle: this.aimAngle,
      crouch: this.crouching ? 1 : 0,
    });
    if (this.eliminated) this.weapon?.setVisible(false);
  }

  /** Cheap shadow projection: probe downward up to 300px for terrain. */
  _shadowY() {
    const bodies = this.$.world.groundBodies;
    if (!bodies || !this.body) return this.body.position.y + 26;
    const x = this.body.position.x;
    const y = this.body.position.y;
    const hits = this.scene.matter.query.ray(
      bodies,
      { x, y: y + 20 },
      { x, y: y + 320 },
      2,
    );
    if (!hits.length) return Math.min(this.body.position.y + 120, 720);
    const hit = hits[0];
    const body = hit.body ?? hit.bodyB ?? hit.bodyA;
    return body ? body.bounds.min.y : this.body.position.y + 120;
  }

  /* ------------------------------------------------------------------ */

  resetForRound() {
    this.hp = this.maxHp;
    this.eliminated = false;
    this.eliminatedTick = -1;
    this.killedBy = 0;
    this.canAct = false;
    this.hurtFlashMs = 0;
    this.shieldTimerMs = 0;
    this.hasShield = false;
    this.overdriveActive = false;
    this.invulnMs = 0;
    this._clearTint();
  }

  /** Destroy per-round Matter body but keep visuals for reuse. */
  despawn() {
    if (this.body) {
      this.$.physics?.removeBody?.(this.body);
      // `matter.world` is null once the scene has shut down (Results/transition),
      // and cleanup must stay safe when called from destroy().
      try {
        this.scene?.matter?.world?.remove?.(this.body);
      } catch {
        /* already torn down */
      }
      this.body = null;
    }
    this.sprite?.setVisible(false);
    this.shadow?.setVisible(false);
    this.weapon?.setVisible(false);
  }

  destroy() {
    this.despawn();
    this.weapon?.destroy();
    this.weapon = null;
    this.sprite?.destroy();
    this.shadow?.destroy();
    this.sprite = null;
    this.shadow = null;
    this.$.input = null;
    this.scene = null;
  }
}

export { PALETTE };
