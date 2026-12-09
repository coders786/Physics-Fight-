import { PHYSICS_CONFIG, MATERIALS } from '../config/physicsConfig.js';
import { clamp } from '../utils/MathUtils.js';

/**
 * PHYSICS MANAGER
 *
 * Owns the fixed-timestep simulation loop. The Phaser Matter world is created
 * with `autoUpdate: false`, and this manager advances `Matter.Engine` exactly
 * 60 times per second regardless of render frame rate. That guarantees:
 *   - identical, tick-stable damage windows (2-tick DRAW evaluation)
 *   - no tunnelling spikes after tab-switches or long frames
 *   - deterministic replay of 10+ rounds with identical body counts
 *
 * Sequencing per fixed tick:
 *   1. onStep callbacks (fighters read input, apply forces)
 *   2. matter.world.step()  -> Matter runs its solver and emits collision events
 *   3. onAfterStep callbacks (combat resolves hits, projectiles advance)
 *
 * Hook surface for later chunks:
 *   registerMaterialProfile(name, cfg)   physicsConfig material table extension
 *   onStep(fn) / onAfterStep(fn)         gameplay subscriptions
 *   addBody / removeBody                 registry to prove zero body leaks
 */
export class PhysicsManager {
  constructor(scene) {
    this.scene = scene;
    this.matter = scene.matter;
    this.world = scene.matter?.world ?? null;
    this.engine = this.world?.engine ?? null;
    // Matter.Query lives on the MatterPhysics plugin (scene.matter), not World.
    this.query = scene.matter?.query ?? null;

    this.accumulator = 0;
    this.tick = 0;
    this.timeScale = 1;
    /** @type {Set<Function>} */
    this._onStep = new Set();
    /** @type {Set<Function>} */
    this._onAfterStep = new Set();
    this._running = false;
    this._lastFrameTime = 0;
    this._lastWallTime = 0;
    this._bodyRegistry = new Map();
    this._materials = { ...MATERIALS };
    this._onMaterial = null;
    this._pauseDepth = 0;
    this.profile = {
      lastStepCount: 0,
      /** Duration of the most recent fixed step, in ms (dev overlay). */
      lastStepMs: 0,
      totalTicks: 0,
      stepsSkipped: 0,
    };

    this._tickHandler = this._runTick.bind(this);

    if (this.world) {
      this.world.autoUpdate = false;
      this.world.enabled = true;
      // Spec 2.2: stable stacks and bridges without a large CPU cost.
      this.world.engine.constraintIterations = PHYSICS_CONFIG.CONSTRAINT_ITERATIONS;
      this.world.engine.positionIterations = PHYSICS_CONFIG.POSITION_ITERATIONS;
      this.world.engine.velocityIterations = PHYSICS_CONFIG.VELOCITY_ITERATIONS;
      this.world.engine.enableSleeping = PHYSICS_CONFIG.SLEEPING_ENABLED;
    }

    /** Bodies pending budget eviction, lowest priority first (spec 2.10). */
    this._budgetExceeded = false;
    /** Called by the owner when the dynamic budget is exceeded. */
    this.onBudgetExceeded = null;
  }

  /**
   * Enforce the dynamic-body budget (spec 2.2 / 2.10).
   *
   * Order of sacrifice is fixed: debris first, then the oldest loose body that
   * is already outside the frame. A body a fighter is standing on is never
   * removed — the callback the owner installs decides what is safe.
   * @returns {number} number of bodies evicted
   */
  enforceBodyBudget() {
    const budget = PHYSICS_CONFIG.DYNAMIC_BODY_BUDGET;
    let evicted = 0;
    let guard = 0;
    while (this.getDynamicBodyCount() > budget && guard < 200) {
      guard += 1;
      const victim = this.onBudgetExceeded?.();
      if (!victim) break;
      this.removeBody(victim);
      try {
        this.world?.remove?.(victim);
      } catch {
        /* already gone */
      }
      evicted += 1;
    }
    return evicted;
  }

  /** True while the dynamic body count exceeds the budget. */
  isOverBudget() {
    return this.getDynamicBodyCount() > PHYSICS_CONFIG.DYNAMIC_BODY_BUDGET;
  }

  init() {
    this._running = true;
    this.accumulator = 0;
    this._lastFrameTime = this.scene.time.now;
    this._lastWallTime = performance.now();
    // A paused tab should not accumulate a giant backlog. Pause/resume are
    // explicit so PhysicsManager can also stop one-off timer systems cleanly.
    this._visibilityHandler = () => {
      if (document.hidden) this.pause();
      else this.resume();
    };
    document.addEventListener('visibilitychange', this._visibilityHandler);
    return this;
  }

  /** Stop accumulating fixed ticks (unpauses resume later). */
  pause() {
    if (!this._running) return;
    this._running = false;
    this._pauseDepth += 1;
    this.accumulator = 0;
  }

  resume() {
    if (this._pauseDepth > 0) this._pauseDepth -= 1;
    if (this._running) return;
    this._running = true;
    this._lastFrameTime = this.scene.time.now;
    this._lastWallTime = performance.now();
    this.accumulator = 0;
  }

  /** Fully suspend/un-suspend, e.g. during black-hold scene teardown. */
  setSuspended(suspended) {
    if (suspended) this.pause();
    else this.resume();
  }

  /**
   * Called from ArenaScene.update(time, delta). Advances the fixed accumulator
   * and runs 0..MAX_STEPS_PER_FRAME physics ticks.
   */
  update(time, delta) {
    if (!this._running || !this.world) return 0;

    // Derive the frame delta from wall-clock time, not the renderer's smoothed
    // delta. On low-fps machines (software rasterisers, weak GPUs) Phaser's
    // delta is capped and smoothed, which would silently make the simulation
    // run in slow motion. Wall-clock elapsed is capped at MAX_FRAME_DELTA_MS so
    // a tab switch or a 500ms hitch cannot explode the sim.
    const now = performance.now();
    const wallDelta = this._lastWallTime > 0 ? now - this._lastWallTime : delta;
    this._lastWallTime = now;
    const frameDelta = clamp(wallDelta, 0, PHYSICS_CONFIG.MAX_FRAME_DELTA_MS);
    this.accumulator += frameDelta * this.timeScale;

    const stepMs = PHYSICS_CONFIG.FIXED_STEP_MS;
    let steps = 0;
    while (this.accumulator >= stepMs && steps < PHYSICS_CONFIG.MAX_STEPS_PER_FRAME) {
      this._runTick();
      this.accumulator -= stepMs;
      steps += 1;
    }
    if (steps === PHYSICS_CONFIG.MAX_STEPS_PER_FRAME && this.accumulator > stepMs) {
      // Dropped time rather than spiralling.
      this.accumulator = 0;
      this.profile.stepsSkipped += 1;
    }
    this.profile.lastStepCount = steps;
    this._lastFrameTime = time;
    return steps;
  }

  _runTick() {
    this.tick += 1;
    const startedAt = performance.now();
    for (const fn of this._onStep) fn(this.tick);
    try {
      this.world.step(PHYSICS_CONFIG.FIXED_STEP_MS);
    } catch (err) {
      // A malicious/NaN body should never kill the entire simulation.
      console.error('[PhysicsManager] world.step failed', err);
    }
    for (const fn of this._onAfterStep) fn(this.tick);
    this._applyVelocityClamp();
    this._cullOutOfBounds();
    if (this.isOverBudget()) this.enforceBodyBudget();
    this.profile.totalTicks = this.tick;
    // Real cost of one fixed step, read by the dev overlay (spec 1.10).
    this.profile.lastStepMs = performance.now() - startedAt;
  }

  /** Dynamic (non-static) body count — dev overlay / leak reporting. */
  getDynamicBodyCount() {
    let count = 0;
    for (const body of this._bodyRegistry.values()) {
      if (body && !body.isStatic) count += 1;
    }
    return count;
  }

  /**
   * Every registered dynamic body, as an array.
   *
   * ContactManager iterates this each step, so it allocates once per call and
   * nothing else; callers must not retain the array across steps.
   */
  dynamicBodies() {
    const out = [];
    for (const body of this._bodyRegistry.values()) {
      if (body && !body.isStatic) out.push(body);
    }
    return out;
  }

  /** Static body count — dev overlay / leak reporting. */
  getStaticBodyCount() {
    let count = 0;
    for (const body of this._bodyRegistry.values()) {
      if (body && body.isStatic) count += 1;
    }
    return count;
  }

  /** Constraints registered with the shared Matter world. */
  getConstraintCount() {
    const constraints = this.world?.localWorld?.constraints ?? this.engine?.world?.constraints;
    return Array.isArray(constraints) ? constraints.length : 0;
  }

  /**
   * Remove bodies that have left the playable volume (spec 2.2).
   *
   * The world has no bounds, so objects leave the frame freely. Anything below
   * y=900 or outside x=-300..1580 is unreachable and would otherwise accumulate
   * forever. Fighters are excluded — their elimination is CombatManager's job.
   */
  _cullOutOfBounds() {
    for (const [id, body] of this._bodyRegistry) {
      if (!body || body.isStatic) continue;
      if (body.ffKind === 'fighter') continue;
      const p = body.position;
      if (
        p.y > PHYSICS_CONFIG.REMOVE_BELOW_Y ||
        p.x < PHYSICS_CONFIG.REMOVE_LEFT_X ||
        p.x > PHYSICS_CONFIG.REMOVE_RIGHT_X
      ) {
        this._bodyRegistry.delete(id);
        try {
          this.world?.remove?.(body);
        } catch {
          /* already gone */
        }
      }
    }
  }

  /** Prevent runaway velocities from tunnelling bodies out of the arena. */
  _applyVelocityClamp() {
    const maxV = PHYSICS_CONFIG.VELOCITY_CLAMP;
    for (const body of this._bodyRegistry.values()) {
      if (!body || body.isStatic || body.isSleeping) continue;
      const v = body.velocity;
      if (!v) continue;
      const speed = Math.hypot(v.x, v.y);
      if (speed > maxV) {
        const scale = maxV / speed;
        // Matter bodies are plain objects; setting velocity directly is safe
        // and cheaper than Body.setVelocity per body.
        v.x *= scale;
        v.y *= scale;
      }
      if (Math.abs(body.angularVelocity) > PHYSICS_CONFIG.ANGULAR_CLAMP) {
        body.angularVelocity = Math.sign(body.angularVelocity) * PHYSICS_CONFIG.ANGULAR_CLAMP;
      }
    }
  }

  /** Subscribe to pre-step. Returns an unsubscribe function. */
  onStep(fn) {
    this._onStep.add(fn);
    return () => this._onStep.delete(fn);
  }

  /** Subscribe to post-step. Returns an unsubscribe function. */
  onAfterStep(fn) {
    this._onAfterStep.add(fn);
    return () => this._onAfterStep.delete(fn);
  }

  /**
   * Registry used for leak detection + velocity clamping. Every gameplay body
   * (terrain, blocks, fighters, projectiles, props) must be registered.
   */
  addBody(body, meta = {}) {
    if (!body) return null;
    this._bodyRegistry.set(body.id, body);
    if (meta.kind) body.ffKind = meta.kind;
    return body;
  }

  removeBody(body) {
    if (!body) return;
    this._bodyRegistry.delete(body.id);
  }

  getBodyCount() {
    return this._bodyRegistry.size;
  }

  /** Debug/QA: list registered body kinds and counts. */
  getBodyReport() {
    const counts = {};
    for (const body of this._bodyRegistry.values()) {
      const kind = body.ffKind || 'unknown';
      counts[kind] = (counts[kind] || 0) + 1;
    }
    return counts;
  }

  /**
   * CHUNK 2 HOOK — register a material profile at runtime. Combat/Destruction
   * managers read from `getMaterial(name)`.
   */
  registerMaterialProfile(name, cfg) {
    this._materials[name] = {
      label: name,
      density: 0.002,
      friction: 0.5,
      frictionStatic: 0.8,
      frictionAir: 0.01,
      restitution: 0.05,
      blockHp: 60,
      debrisTint: 0x999999,
      ...cfg,
    };
    if (this._onMaterial) this._onMaterial(name, this._materials[name]);
    return this._materials[name];
  }

  getMaterial(name) {
    return this._materials[name] || this._materials.stone;
  }

  getMaterialTable() {
    return this._materials;
  }

  onMaterialRegistered(fn) {
    this._onMaterial = fn;
  }

  setTimeScale(scale) {
    this.timeScale = clamp(scale, 0, 2);
  }

  /**
   * World-space ray hit test. Used by projectiles (swept rays) and the pickup
   * spawner hook. Returns the first non-sensor body hit, or null.
   */
  raycast(x1, y1, x2, y2, filterFn = null) {
    if (!this.world) return null;
    const bodies = this.world.getBodies().filter((b) => !b.isSensor);
    const results = this.query.ray(bodies, { x: x1, y: y1 }, { x: x2, y: y2 }, 2);
    for (const hit of results) {
      const body = hit.bodyA && hit.bodyA.isStatic === undefined ? hit.bodyA : hit.body;
      const candidate = body || hit.bodyA || hit.bodyB;
      if (!candidate) continue;
      if (filterFn && !filterFn(candidate)) continue;
      return { body: candidate, collision: hit };
    }
    return null;
  }

  /** Body registry integrity: call after arena teardown to assert zero leaks. */
  assertClean() {
    const stray = this.getBodyCount();
    if (stray !== 0) {
      console.warn(`[PhysicsManager] ${stray} body/bodies still registered after teardown`, this.getBodyReport());
    }
    return stray;
  }

  reset() {
    this.tick = 0;
    this.accumulator = 0;
    this.timeScale = 1;
    this._bodyRegistry.clear();
    this.profile = { lastStepCount: 0, lastStepMs: 0, totalTicks: 0, stepsSkipped: 0 };
  }

  destroy() {
    this._running = false;
    if (this._visibilityHandler) {
      document.removeEventListener('visibilitychange', this._visibilityHandler);
      this._visibilityHandler = null;
    }
    this._onStep.clear();
    this._onAfterStep.clear();
    this._bodyRegistry.clear();
    this.world = null;
    this.engine = null;
    this.query = null;
    this.matter = null;
  }
}
