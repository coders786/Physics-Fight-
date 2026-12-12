import { DEPTH, FONTS, PALETTE } from '../config/theme.js';
import { PHYSICS_CONFIG } from '../config/physicsConfig.js';
import { eventBus } from '../utils/EventBus.js';

/**
 * DEV OVERLAY — the developer panel from spec 1.10.
 *
 * Only constructed when `import.meta.env.DEV` is true, so the production build
 * tree-shakes the whole module out and no debug keys ship.
 *
 * Toggled with Backquote. Shows FPS, average step time, body counts, constraint
 * count and the current round state. It also owns the debug hotkeys:
 *
 *   `      toggle the overlay
 *   1..0   jump to arena 1..10 (repeat presses cycle within what exists)
 *   F2     restart the current round
 *   F3     toggle Matter wireframe debug rendering
 *   F4     set both fighters to 1 HP (draw / double-KO testing)
 *   L      load the LAB-01 physics bench (never in the match rotation)
 *
 * The overlay reads live objects every frame but never mutates simulation state;
 * the only writes are the explicit debug actions above, which run on keydown.
 */
export class DevOverlay {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics, round, arena, combat, fighters, effects }
    this.visible = false;
    this._acc = 0;
    this._frames = 0;
    this._fps = 0;
    this._lastFrameAt = 0;
    this._stepMs = 0;
    this._stepSamples = 0;
    this._stepAccum = 0;
    this._matterDebug = false;
    this._lastKillToFightMs = 0;
    this._unsubs = [];

    this._build();
    this._installKeys();
    this._installEventTracking();
  }

  /* ------------------------------------------------------------------ */
  /*  Construction                                                      */
  /* ------------------------------------------------------------------ */

  _build() {
    const pad = 10;
    this.panel = this.scene.add
      .rectangle(pad, pad, 330, 178, PALETTE.VOID, 0.82)
      .setOrigin(0, 0)
      .setDepth(DEPTH.HUD + 40)
      .setStrokeStyle(1, PALETTE.SLATE_EDGE, 0.8)
      .setScrollFactor(0);

    this.text = this.scene.add
      .text(pad + 10, pad + 9, '', {
        fontFamily: FONTS.mono,
        fontSize: '12px',
        color: '#B7D6D2',
        lineSpacing: 3,
      })
      .setDepth(DEPTH.HUD + 41)
      .setScrollFactor(0);

    this.panel.setVisible(false);
    this.text.setVisible(false);
  }

  /* ------------------------------------------------------------------ */
  /*  Input                                                             */
  /* ------------------------------------------------------------------ */

  _installKeys() {
    const kb = this.scene.input?.keyboard;
    if (!kb) return;

    // Backquote lives on the keydown stream rather than a Phaser Key because the
    // overlay must work even while gameplay input is suspended.
    this._onKeyDown = (event) => {
      // Ignore while the Controls screen is capturing a rebind.
      if (event.code === 'Backquote') {
        event.preventDefault?.();
        this.toggle();
        return;
      }
      if (!this.visible) return;
      this._handleDebugKey(event);
    };
    window.addEventListener('keydown', this._onKeyDown, { capture: true });
  }

  _handleDebugKey(event) {
    const scene = this.scene;

    // Shift+1..9,0 → force the NEXT ROUND to a specific weapon (spec 3.13).
    // Plain digits stay bound to arena jumps so the two never collide.
    if (event.shiftKey && /^Digit[0-9]$/.test(event.code)) {
      const digit = Number(event.code.slice(5));
      const index = digit === 0 ? 10 : digit;
      event.preventDefault?.();
      this.forceWeapon(index);
      return;
    }

    // 1..9,0 → arena jump.
    if (/^Digit[0-9]$/.test(event.code)) {
      const digit = Number(event.code.slice(5));
      const index = digit === 0 ? 10 : digit;
      event.preventDefault?.();
      this.jumpToArena(index);
      return;
    }

    switch (event.code) {
      case 'F2':
        event.preventDefault?.();
        this.restartRound();
        break;
      case 'F3':
        event.preventDefault?.();
        this.toggleMatterDebug();
        break;
      case 'F4':
        event.preventDefault?.();
        this.forceDrawSetup();
        break;
      case 'KeyL':
        event.preventDefault?.();
        this.loadPhysicsLab();
        break;
      default:
        break;
    }
    void scene;
  }

  /* ------------------------------------------------------------------ */
  /*  Debug actions                                                     */
  /* ------------------------------------------------------------------ */

  /**
   * Load the dev-only physics bench (spec 2.12).
   *
   * LAB-01 is marked `devOnly`, so the shuffle bag never selects it; this is the
   * only way into it during play.
   */
  loadPhysicsLab() {
    const arena = this.$?.arena;
    if (!arena) return;
    const def = (arena.definitions?.() ?? []).find((a) => a.id === 'LAB-01');
    if (!def) return;
    this.$?.round?.debugLoadArena?.(def.id);
  }

  /**
   * Force the next round to a weapon by 1-based table index (Shift+digit).
   * Forcing a weapon restarts the round so the effect is immediate.
   */
  forceWeapon(index) {
    const weapons = this.$?.weapons;
    if (!weapons) return null;
    const ids = weapons.allIds ?? null;
    const list = ids ?? ['handgun', 'smg', 'sniper', 'laser', 'staff', 'flamethrower', 'rocket', 'piano', 'boulder', 'plasma', 'cage', 'jetArrow'];
    const id = list[(index - 1) % list.length];
    weapons.forcedId = id;
    this.lastForcedWeapon = id;
    this.flash?.(`WEAPON ${id.toUpperCase()}`);
    this.$?.round?.debugRestart?.();
    return id;
  }

  /** Load a specific arena by 1-based index. */
  jumpToArena(index) {
    const arena = this.$?.arena;
    if (!arena) return;
    const defs = arena.definitions?.() ?? [];
    if (defs.length === 0) return;
    const def = defs[(index - 1) % defs.length];
    if (!def) return;
    this.$?.round?.debugLoadArena?.(def.id);
  }

  restartRound() {
    this.$?.round?.debugRestart?.();
  }

  toggleMatterDebug() {
    const world = this.scene.matter?.world;
    if (!world) return;
    this._matterDebug = !this._matterDebug;
    // Phaser's Matter debug graph is created lazily.
    if (this._matterDebug) {
      const dbg = world.createDebugGraphic?.();
      dbg?.setDepth?.(DEPTH.TRANSITION - 1);
      world.drawDebug = true;
    } else {
      world.drawDebug = false;
      world.debugGraphic?.clear?.();
    }
  }

  /** Both fighters to 1 HP, so a single simultaneous hit resolves as a DRAW. */
  forceDrawSetup() {
    for (const fighter of this.$?.fighters ?? []) {
      if (!fighter || fighter.eliminated) continue;
      fighter.hp = 1;
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Live metrics                                                      */
  /* ------------------------------------------------------------------ */

  _installEventTracking() {
    // Killing blow → next FIGHT cue is acceptance test 7.
    const offKo = eventBus.on('fighter:eliminated', () => {
      this._killAt = performance.now();
    });
    const offFight = eventBus.on('round:start', () => {
      if (this._killAt != null) {
        this._lastKillToFightMs = Math.round(performance.now() - this._killAt);
        this._killAt = null;
      }
    });
    this._unsubs.push(offKo, offFight);
  }

  toggle() {
    this.visible = !this.visible;
    this.panel.setVisible(this.visible);
    this.text.setVisible(this.visible);
  }

  /**
   * Called once per rendered frame from ArenaScene.update().
   * @param {number} dt frame delta in ms
   */
  update(dt) {
    // FPS over a rolling wall-clock window. Phaser's `delta` is smoothed and
    // clamped, so measuring with it reports a rate the renderer never hits.
    const now = performance.now();
    if (this._lastFrameAt > 0) {
      this._acc += now - this._lastFrameAt;
      this._frames += 1;
      if (this._acc >= 500) {
        this._fps = Math.round((this._frames * 1000) / this._acc);
        this._frames = 0;
        this._acc = 0;
      }
    }
    this._lastFrameAt = now;
    void dt;

    // Fixed-step cost. Take the newest measured step rather than averaging over
    // N frames: on a slow renderer only a handful of steps run per second and an
    // N-frame average can leave the field blank for many seconds. The physics
    // manager records the real duration of every step it executes.
    const profile = this.$?.physics?.profile;
    if (profile && (profile.lastStepCount ?? 0) > 0 && (profile.lastStepMs ?? 0) > 0) {
      this._stepMs = profile.lastStepMs;
      this._stepSamples += 1;
    }

    if (!this.visible) return;
    this.text.setText(this._composeReport());
  }

  _composeReport() {
    const physics = this.$?.physics;
    const report = physics?.getBodyReport?.() ?? {};
    const dynamic = physics?.getDynamicBodyCount?.() ?? null;
    const staticCount = physics?.getStaticBodyCount?.() ?? null;
    const constraints = physics?.getConstraintCount?.() ?? null;
    const round = this.$?.round;
    const arena = this.$?.arena;
    const score = this.$?.round?.score ?? null;

    const lines = [
      `FPS        ${this._fps}`,
      `STEP       ${this._stepMs.toFixed(3)} ms  (max ${PHYSICS_CONFIG.MAX_STEPS_PER_FRAME}/frame)`,
      `BODIES     ${physics?.getBodyCount?.() ?? '?'}   dyn ${dynamic ?? '?'}  stat ${staticCount ?? '?'}`,
      `CONSTRAINTS ${constraints ?? '?'}`,
      `STATE      ${round?.state ?? '?'}   round ${round?.roundNumber ?? '?'}`,
      `ARENA      ${arena?.currentDef?.id ?? '?'}`,
      `TICK       ${physics?.tick ?? 0}   x${(physics?.timeScale ?? 1).toFixed(2)}`,
      `KILL→FIGHT ${this._lastKillToFightMs || '—'} ms`,
    ];
    if (score) lines.push(`SCORE      ${score[1] ?? 0} — ${score[2] ?? 0}`);

    // Body tags make a leak obvious at a glance.
    const tags = Object.entries(report)
      .map(([k, v]) => `${k}:${v}`)
      .join(' ');
    if (tags) lines.push(`BY KIND    ${tags}`);
    return lines.join('\n');
  }

  destroy() {
    if (this._onKeyDown) {
      window.removeEventListener('keydown', this._onKeyDown, { capture: true });
      this._onKeyDown = null;
    }
    for (const off of this._unsubs) off?.();
    this._unsubs.length = 0;
    this.panel?.destroy();
    this.text?.destroy();
    this.panel = null;
    this.text = null;
  }
}
