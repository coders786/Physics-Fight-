# PHYSICS FIGHT

A two-player, same-keyboard, physics-driven arena fighting game. Two square
fighters drop into a destructible arena, each gets a weapon, and the last one
standing scores a point. First to 3, 5 or 7 wins the match.

Built with **Phaser `4.2.1`** (the "Giedi" release line) and **Matter.js**, as
plain ES modules bundled by **Vite**.

> **Phaser version: 4.2.1** — major version **4**.
> `phaser@beta` on npm still resolves to an older `4.0.0-rc` build, so this
> project pins `phaser@4.2.1` explicitly. Never install the `beta` tag, and never
> use the `phaser-arcade-physics` build — this game is Matter-only.

---

## Quick start

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # production bundle in dist/
npm run preview  # serve the production build
npm run lint     # import hygiene + forbidden-API check
```

Requires Node 20 or newer.

---

## Controls

Two players share one keyboard. Defaults deliberately spread across different
keyboard rows and both hands so ordinary keyboards do not ghost.

| Action     | Player 1 | Player 2          |
| ---------- | -------- | ----------------- |
| Jump       | `W`      | `Arrow Up`        |
| Move left  | `A`      | `Arrow Left`      |
| Move right | `D`      | `Arrow Right`     |
| Aim down   | `S`      | `Arrow Down`      |
| Fire       | `F`      | `Enter`           |
| Dash       | `Q`      | `Right Shift`     |

**Left Shift** is also accepted for Player 2's dash until the binding is rebound.

Navigation: `W`/`S` or arrow keys to move, `F` or `Enter` to confirm, `Esc` to
go back.

### Keyboard ghosting

Ghosting (some keys failing to register while others are held) is a hardware
limitation of cheap and laptop keyboards. No software can fix it, which is why
the defaults avoid clustering each player's keys together. If you still lose
inputs, open **CONTROLS** and rebind your dash — the game suggests `/` or
`Numpad 0`, which sit far from the movement cluster. Bindings save instantly to
`localStorage`; **RESET DEFAULTS** restores the table above.

---

## How a round works

1. **Arena load** — the previous arena is fully destroyed, the next is built, both
   fighters spawn mirrored about `x = 640` facing each other, and weapons are
   assigned from a shuffle bag.
2. **Intro** — shutters open, the arena name is stencilled, `READY`, then `FIGHT`.
   Input unlocks exactly when `FIGHT` appears.
3. **Fight** — full simulation. A fighter is eliminated at 0 HP or by falling
   past `y = 840`, 120 px below the frame.
4. **Resolve** — the survivor keeps control. If both fighters die within the same
   2 physics ticks, the round is a **DRAW** and nobody scores.
5. **Transition** — shutters close, the next arena loads during the black hold.
   Killing blow to the next `FIGHT` cue stays under 3.5 s.

## Fixed facts

| Constant              | Value     |
| --------------------- | --------- |
| Resolution            | 1280x720  |
| Grid                  | 22 cols x 12 rows, 58 px tiles |
| Grid origin           | x = 2, y = 24 |
| HUD safe band         | top 64 px (no tile in row 0) |
| Kill plane            | y = 840   |
| Gravity               | 0.55 px/step^2 |
| Fixed physics step    | 16.667 ms (60 Hz) |
| Max steps per frame   | 4         |
| Fighter size          | 52x52 px  |
| Max HP                | 100       |
| Player 1 / 2 colour   | `#6B6BE8` / `#EE6B5B` |
| Solver iterations     | 8 position / 6 velocity / 3 constraint |
| Velocity clamp        | 28 px/step, 0.6 rad/step |
| Dynamic body budget   | 90 |

### Fighter movement (all measured in fixed steps, never milliseconds)

| Behaviour | Value |
| --- | --- |
| Run speed | 5.2 px/step (312 px/s) |
| Jump | -12.4 px/step, about 135 px peak (2.3 tiles) |
| Jump cut | release clamps to -6.5, about 58 px (1 tile) |
| Coyote time | 6 steps after leaving a ledge |
| Jump buffer | 7 steps before landing |
| Corner / ledge forgiveness | 6 px |
| Dash | 15 px/step x 9 steps = 135 px, 8-way |
| Dash exit | 55% speed, capped at 8 px/step |
| Dash cooldown | 96 steps (1.6 s) from the end of the dash |
| Dash i-frames | light projectiles only, first 6 steps |

### Materials

The body has **zero friction**; all ground feel comes from the controller
reading the surface it stands on.

| Material | Friction | Restitution | Run accel | Stop decel | Max speed | Slide at full speed |
| --- | --- | --- | --- | --- | --- | --- |
| wood  | 0.55 | 0.12 | 1.00 | 1.00 | 1.00 | 0.42 tiles |
| ice   | 0.03 | 0.10 | 0.55 | 0.12 | 1.00 | 3.84 tiles |
| snow  | 0.80 | 0.02 | 1.35 | 1.50 | 0.85 | 0.29 tiles |
| stone | 0.85 | 0.05 | 1.50 | 1.60 | 0.90 | 0.36 tiles |

### Masses

Mass is **set from a table**, never derived from sprite area x density.

| Object | Mass | Collider |
| --- | --- | --- |
| Fighter | 10 | 52x52 chamfered box |
| Small crate | 4 | 36x36 box |
| Large crate | 9 | 58x58 box |
| Loose wood tile | 9 | 58x58 box |
| Loose ice tile | 8 | 58x58 box |
| Loose stone tile | 22 | 58x58 box |
| Bridge plank | 5 | 58x20 box |
| Boulder | 45 | 9-sided polygon, r30 |
| Piano | 90 | compound 96x62 |
| Cage | 12 | four thin walls |

Push force scales as `10 / (10 + mass)`, so a crate shifts readily, a boulder
barely moves, and a piano is a wall. A crate can never move a boulder.

---

## Architecture

Rendering and simulation are deliberately separate. Gameplay advances only in
fixed 60 Hz steps; the render loop reads state and never advances it.

```
src/
  main.js                 boot, recovery handlers, QA hooks
  config/                 one file per concern
    theme.js              WORLD / DEPTH / PALETTE (dependency-free)
    gameConfig.js         Phaser config, scene registry
    physicsConfig.js      Matter tuning, materials, collision categories
    controlsConfig.js     bindings, keycaps, DOM-code → keyCode table
    matchConfig.js        round pacing, win scores, persisted match length
    feelConfig.js         presentation-only tuning (shake, hit-stop, squash)
  scenes/                 Boot, Preload, Menu, Controls, Arena, Results
  systems/                one manager per system
    PhysicsManager        fixed-step accumulator, body registry, raycasts
    InputManager          physical key codes, per-player snapshots
    CombatManager         the only writer of fighter HP
    WeaponManager         equip, fire cadence, ammo, reload
    ProjectileSystem      pooling, swept hit detection, gravity
    DestructionManager    block damage, stages, constraints
    ArenaManager          shuffle bag, build/teardown
    RoundManager          15-step FSM (intro → fight → resolve → transition)
    EffectsManager        shake, hit-stop, particles, shutters
    AudioManager          Web Audio synthesis, no audio files
    PickupManager         safe-drop scheduling shell for later chunks
  entities/               Fighter, Projectile, Weapon, DestructibleBlock,
                          PhysicalObject, Pickup, Debris
  arenas/                 ArenaDefinitions, ArenaBuilder
  weapons/                WeaponDefinitions, WeaponBehaviors
  ui/                     HUD, Scoreboard, MainMenu, ResultBanner,
                          WeaponDisplay, Shutters, DevOverlay,
                          OffScreenIndicator
  utils/                  Math, collision, random, object pool, EventBus
  assets/TextureFactory   procedural canvas texture baking (no image files)
```

### Rules the code enforces

- **Matter only.** No Arcade Physics anywhere, even temporarily.
- **One damage source.** Fighter HP is only ever written by
  `CombatManager.applyDamage()`.
- **Fixed step.** Frame rate can never change jump height, speed or cooldowns.
- **No leaks across rounds.** Bodies, tweens and timers are torn down between
  rounds and the count is asserted.
- **One event bus.** Cross-system communication goes through
  `utils/EventBus.js`, not direct calls into another system's internals.

`npm run lint` fails the build on Arcade Physics, on Phaser 3 APIs that Phaser 4
removed (`preFX`, `postFX`, `BitmapMask`, `Phaser.Geom.Point`, custom
`WebGLPipeline` subclasses) and on relative imports that do not resolve.

### Simulation order inside one fixed step

1. `InputManager.sample()` — latch pressed flags for this step
2. Fighter controllers write velocities
3. Weapons and projectiles update
4. `world.step(16.667)`
5. Contact processing and ground detection
6. `CombatManager` flushes queued damage exactly once
7. `RoundManager` checks for elimination

Visual-only work (tweens, particles, HUD, squash and stretch) runs once per
rendered frame and never writes to a Matter body.

---

## Developer tools (dev builds only)

Active only when `import.meta.env.DEV` is true, so nothing ships in production.

| Key            | Action |
| -------------- | ------ |
| `` ` ``        | Toggle overlay: FPS, step time, body/constraint counts, round state, kill→fight latency |
| `1` … `0`      | Jump to arena 1 … 10 |
| `F2`           | Restart the current round |
| `F3`           | Toggle Matter wireframe debug rendering |
| `F4`           | Set both fighters to 1 HP (draw / double-KO testing) |
| `L`            | Load `LAB-01`, the dev physics lab (never in the match rotation) |

The physics lab (`LAB-01`) is a bench, not an arena: four full-width material
bands for stopping-distance tests, a 26.6-degree ice ramp, a two-tile step and a
six-tile gap on the upper deck, and a crate / large crate / boulder / piano row
for mass and push tests. `ARENA_IDS` excludes any definition marked `devOnly`,
so it cannot appear in a real match.

---

## Tab visibility and resizing

Hiding the tab stops the accumulator immediately, suspends audio and clears held
keys, so a fighter cannot keep walking into a pit while you are elsewhere.
Returning shows a `PAUSED` plate; **any key** resumes. The canvas uses
`Scale.FIT` with `autoCenter`, so resizing keeps a 16:9 letterbox with no
scrollbars and correct pointer coordinates.

---

## Chunk status

This repository contains **Chunks 1-2: Core Foundation and the Physics World**.

### Chunk 1 — Core Foundation (done)

- Six scenes with the full Menu → Controls → Arena → Results flow
- Both players controllable simultaneously with rebindable input
- HP-zero and ring-out eliminations, simultaneous-DRAW handling
- First-to-3/5/7 matches with a Results screen and REMATCH
- Shutter transitions, HUD, scoreboard and off-screen fighter indicators

### Chunk 2 — Physics World & Movement (done)

- 0.55 px/step^2 gravity with weighted falls, apex hang and terminal velocity
- Material-aware fighter controller: acceleration, stopping and slope slide all
  read the surface underfoot
- Four-state controller (GROUNDED / AIRBORNE / DASHING / TUMBLING) with coyote
  time, jump buffering, variable jump height, corner correction and ledge
  forgiveness
- Eight-way dash with startup i-frames against light projectiles only
- HP-scaled knockback composer with 80/20 direction, momentum composition,
  12-degree DI, tumble and stumble
- Explicit mass table, boulder and piano props, push force, impact damage,
  per-pair damage cooldown and crush-with-ejection
- Body budget, out-of-bounds culling and sleeping
- `LAB-01`, a dev-only physics lab with four material bands, a 26.6-degree ice
  ramp, a two-tile step, a six-tile gap and a prop mass bench

- Six scenes with the full Menu → Controls → Arena → Results flow
- Both players controllable simultaneously with rebindable input
- HP-zero and ring-out eliminations, simultaneous-DRAW handling
- First-to-3/5/7 matches with a Results screen and REMATCH
- Shutter transitions, HUD, scoreboard and off-screen fighter indicators
- Fixed-step simulation with a dev overlay and leak assertions

Chunks 2–6 extend the physics, weapons, destruction, art and audio on top of
these interfaces. Hooks already in place: `PhysicsManager.registerMaterialProfile`,
`DestructionManager.damageBlock/registerConstraint`, `WeaponBehaviors[id]`,
`ArenaBuilder.build(arenaDef)` and the shared `EventBus`.
