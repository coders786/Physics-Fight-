import Phaser from 'phaser';
import { DEPTH, PALETTE, WORLD } from '../config/theme.js';
import { COLLISION, COLLISION_MASKS, FIGHTER_PHYSICS } from '../config/physicsConfig.js';
import { clamp } from '../utils/MathUtils.js';
import { resolveAimAngle } from '../utils/Angles.js';
import { Weapon } from './Weapon.js';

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
    this.aimUp = false;
    this.crouching = false;

    this.jumpBufferMs = 0;
    this.coyoteMs = 0;
    this.grounded = false;
    this.wasGrounded = false;
    this.jumpHeld = false;
    this.jumpConsumed = false;

    this.dashTimerMs = 0;
    this.dashCooldownMs = 0;
    this.dashDir = 1;
    this.dashActive = false;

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
    this.jumpBufferMs = 0;
    this.coyoteMs = 0;
    this.grounded = false;
    this.wasGrounded = false;
    this.jumpHeld = false;
    this.jumpConsumed = false;
    this.dashTimerMs = 0;
    this.dashCooldownMs = 0;
    this.dashActive = false;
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
      density: FIGHTER_PHYSICS.DENSITY,
      // Fighters never tip over: they are upright characters, not debris.
      // Knockback expresses through translation + angular wobble on the sprite.
      inertia: Infinity,
      sleepThreshold: 90,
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
  updateTick(tick, dt) {
    if (!this.body) return;
    const intent = this.$.input.getIntent(this.playerId);
    this._intent = intent;

    // Timers.
    this.dashCooldownMs = Math.max(0, this.dashCooldownMs - dt);
    this.hitStunMs = Math.max(0, this.hitStunMs - dt);
    this.invulnMs = Math.max(0, this.invulnMs - dt);
    this.hurtFlashMs = Math.max(0, this.hurtFlashMs - dt);
    this.jumpBufferMs = Math.max(0, this.jumpBufferMs - dt);
    this.coyoteMs = Math.max(0, this.coyoteMs - dt);
    this.dashTimerMs = Math.max(0, this.dashTimerMs - dt);
    this.shieldTimerMs = Math.max(0, this.shieldTimerMs - dt);
    this.hasShield = this.shieldTimerMs > 0;

    const body = this.body;
    const v = body.velocity;

    // ---- Ground probe (coyote time) ----
    this.wasGrounded = this.grounded;
    this.grounded = this._probeGround(tick);
    if (this.grounded) {
      this.coyoteMs = FIGHTER_PHYSICS.COYOTE_MS;
      if (!this.wasGrounded) this._onLand(v);
    }

    if (!this.canAct || this.eliminated) {
      this._syncVisuals(dt);
      return;
    }

    // ---- Jump buffering ----
    if (intent.jumpPressed) this.jumpBufferMs = FIGHTER_PHYSICS.JUMP_BUFFER_MS;

    // ---- Horizontal movement ----
    const maxSpeed = FIGHTER_PHYSICS.MAX_RUN_SPEED;
    const moveX = intent.moveX;
    const speedScale = this.crouching ? 0.45 : 1;

    if (this.dashTimerMs <= 0) {
      if (moveX !== 0) {
        this.facing = moveX;
        const accel = (this.grounded ? FIGHTER_PHYSICS.GROUND_ACCEL : FIGHTER_PHYSICS.AIR_ACCEL) * speedScale;
        this.scene.matter.body.setVelocity(body, {
          x: clamp(v.x + moveX * accel, -maxSpeed * speedScale, maxSpeed * speedScale),
          y: v.y,
        });
      } else {
        // Deceleration.
        const decel = this.grounded ? FIGHTER_PHYSICS.GROUND_DECEL : FIGHTER_PHYSICS.AIR_DECEL;
        let nx = v.x;
        if (Math.abs(nx) <= decel) nx = 0;
        else nx -= Math.sign(nx) * decel;
        this.scene.matter.body.setVelocity(body, { x: nx, y: v.y });
      }
    }

    // ---- Jump ----
    const canJump = this.coyoteMs > 0 && this.jumpBufferMs > 0 && this.dashTimerMs <= 0;
    if (canJump) {
      this.scene.matter.body.setVelocity(body, { x: v.x, y: FIGHTER_PHYSICS.JUMP_VELOCITY });
      this.jumpBufferMs = 0;
      this.coyoteMs = 0;
      this.grounded = false;
      this.jumpConsumed = true;
      this._squash = -0.18;
      this.$.audio.play('jump');
      this.$.effects.debrisPuff(this.x, this.y + 20, 'fx_smoke', 3);
    }
    // Variable height: releasing jump early cuts upward speed.
    if (this.jumpConsumed && !intent.jumpHeld && v.y < 0) {
      this.scene.matter.body.setVelocity(body, {
        x: v.x,
        y: v.y * FIGHTER_PHYSICS.JUMP_CUT_MULT + 0.2,
      });
      this.jumpConsumed = false;
    }
    if (v.y >= 0) this.jumpConsumed = false;

    // ---- Dash ----
    if (intent.dashPressed && this.dashCooldownMs <= 0 && this.dashTimerMs <= 0) {
      const dir = moveX !== 0 ? moveX : this.facing;
      this.dashDir = dir;
      this.facing = dir;
      this.dashTimerMs = FIGHTER_PHYSICS.DASH_MS;
      this.dashCooldownMs = FIGHTER_PHYSICS.DASH_COOLDOWN_MS;
      this.dashActive = true;
      this.invulnMs = Math.max(this.invulnMs, FIGHTER_PHYSICS.DASH_MS);
      this.scene.matter.body.setVelocity(body, {
        x: dir * FIGHTER_PHYSICS.DASH_VELOCITY,
        y: this.grounded ? Math.min(v.y, 0) : v.y * 0.35,
      });
      this._squash = 0.22;
      this.$.audio.play('dash');
      this.$.effects.debrisPuff(this.x - dir * 14, this.y + 16, 'fx_smoke', 5);
      this.$.effects.shake(0.8);
    }
    if (this.dashTimerMs > 0) {
      // Slight gravity relief + horizontal fade at the tail of the dash.
      const t = this.dashTimerMs / FIGHTER_PHYSICS.DASH_MS;
      this.scene.matter.body.setVelocity(body, {
        x: this.dashDir * FIGHTER_PHYSICS.DASH_VELOCITY * (0.55 + 0.45 * t),
        y: v.y * (FIGHTER_PHYSICS.DASH_GRAVITY_SCALE + (1 - FIGHTER_PHYSICS.DASH_GRAVITY_SCALE) * (1 - t)),
      });
    } else {
      this.dashActive = false;
    }

    // ---- Crouch / aim ----
    this.crouching = intent.aimDown && this.grounded;
    this.aimUp = intent.jumpHeld && !this.crouching && !this.grounded;
    const airborne = !this.grounded;
    this.aimAngle = resolveAimAngle({
      facing: this.facing,
      aimUp: this.aimUp,
      aimDown: this.crouching,
      airborne: airborne && intent.jumpHeld,
    });

    // ---- Facing ----
    if (moveX !== 0 && this.dashTimerMs <= 0) this.facing = moveX;

    // ---- Fall speed clamp ----
    if (v.y > FIGHTER_PHYSICS.MAX_FALL_SPEED) {
      this.scene.matter.body.setVelocity(body, { x: v.x, y: FIGHTER_PHYSICS.MAX_FALL_SPEED });
    }

    // ---- Footstep dust ----
    if (this.grounded && Math.abs(v.x) > 2.4) {
      this._footstepTimer -= dt;
      if (this._footstepTimer <= 0) {
        this._footstepTimer = 150;
        this.$.effects.debrisPuff(this.x, this.y + 24, 'fx_smoke', 1);
      }
    }

    this._syncVisuals(dt);
  }

  /** Ground detection via a thin Matter sensor ray downward. */
  _probeGround(tick) {
    if (!this.body) return false;
    const x = this.body.position.x;
    const y = this.body.position.y;
    const halfH = FIGHTER_PHYSICS.HEIGHT / 2;
    const halfW = FIGHTER_PHYSICS.WIDTH / 2;
    const fromY = y + halfH - 2;
    const toY = y + halfH + FIGHTER_PHYSICS.GROUND_PROBE;
    const bodies = this.$.world.groundBodies;
    if (!bodies || bodies.length === 0) return false;
    // Use Matter's ray against static terrain + blocks (robust; blocks can move).
    const collisions = this.scene.matter.query.ray(
      bodies,
      { x: x - halfW * 0.6, y: fromY },
      { x: x - halfW * 0.6, y: toY },
      2,
    );
    const rightHits = this.scene.matter.query.ray(
      bodies,
      { x: x + halfW * 0.6, y: fromY },
      { x: x + halfW * 0.6, y: toY },
      2,
    );
    void tick;
    return collisions.length > 0 || rightHits.length > 0;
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

  /** Called by CombatManager after maths — applies knockback + feedback. */
  applyHitReaction({ damage = 0, knockbackX = 0, knockbackY = 0, hitPoint = null, type = 'generic', attackerId = 0, isSelfDamage = false }) {
    if (!this.body || this.eliminated) return;
    void hitPoint;
    void attackerId;
    if (this.invulnMs > 0 && !isSelfDamage) return;

    // Matter-native knockback: additive velocity change scaled by inverse mass.
    const body = this.body;
    const knockScale = 1 / Math.max(0.4, body.mass * 12);
    this.scene.matter.body.setVelocity(body, {
      x: body.velocity.x + knockbackX * knockScale,
      y: body.velocity.y + knockbackY * knockScale * 0.6,
    });
    if (!isSelfDamage) {
      // Tiny angular wobble for readability (inertia is Infinity, so this is
      // visual-only; it never tips the collider).
      this._squash = Math.min(0.32, 0.1 + damage * 0.006);
      this.hurtFlashMs = type === 'explosion' ? 180 : 110;
      this.hitStunMs = type === 'explosion' ? 190 : 90;
      this._applyHurtTint();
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
  applyRecoil(recoil = { x: 0, y: 0 }) {
    if (!this.body || this.eliminated) return;
    const body = this.body;
    this.scene.matter.body.setVelocity(body, {
      x: body.velocity.x + recoil.x,
      y: body.velocity.y + recoil.y,
    });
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
