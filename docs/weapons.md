# Weapon roster — one mechanic each

Weapons are picked at random every round (force one with `?p1w=<id>&p2w=<id>`).
Each weapon now has its own **archetype**: the scene switches on
`WEAPON_SPECS[id].archetype` instead of on the weapon id, so no two weapons
share firing code. The HUD shows the weapon name + tagline under each HP bar.

| Weapon | Archetype | What makes it unique | How to play it |
| --- | --- | --- | --- |
| Duelist Sidearm | `burst` | One trigger pull = **3 rounds** in a tight fan (620 ms between pulls) | Tap-fire mid range; the burst still connects if you are roughly on target |
| Rattle SMG | `spray` | Full-auto with **accuracy bloom**: spread widens while you hold, resets in ~1 s | Hold to suppress, release to re-tighten before a real shot |
| Rail Sniper | `rail` | Hypervelocity slug that **pierces 3 bodies** (cover *and* the fighter behind it) | Shoot through a wall; only the recoil punishes you |
| Burner | `flame` | Only **damage-over-time** source: cone flame ignites for ~2.6 s of chip damage | Get close, then back off and let the burn finish the job |
| Bouncy Plasma | `ricochet` | Ricochet that **charges**: each bounce adds ~9 % speed and ~7 % damage (max 8) | Bank shots; it also hits the shooter once armed |
| Boulder Cannon | `roller` | Heavy round rock with near-zero friction: it **rolls for ~7 s** and grinds blocks apart | Bowl it along the floor; it keeps threatening after it misses |
| Grand Piano | `drop` | No forward shot: the piano **falls from the ceiling** where you aim (250 px ahead) | Aim beside an opponent so the drop lands on them |
| Cage Launcher | `trap` | Lobbed cage that **locks the target in place** for ~2 s (low damage) | Set up a free follow-up hit or a stage hazard push |
| Jet Arrow | `thrust` | No projectile: **you become the projectile** — the dash auto-aims at the nearest opponent and keeps steering at it for 340 ms, 27 on contact | Gap-close, body-check, or curve round a corner; fire it near cover and it chases the enemy for you |
| Rocket Launcher | `rocket` | Splash damage in a 135 px blast + **launch kick**: fire downward to rocket-jump | Use the floor to reposition; splash works around corners |
| Laser Cannon | `beam` | Instant piercing lance that **lingers ~300 ms** as a hot wall (extra hit for anyone who walks into it) | Deny a lane, then punish the dodge |
| Crystal Staff | `homing` | Slow crystal that **steers toward the opponent** (3.6 rad/s turn cap, 1.9 s life) | Fire around cover and let it curve back |

## Collision integrity (cubes never phase)

Cubes are 48 px core hitboxes inside 52 px sprites, simulated at a fixed 90 Hz.
Matter.js has no continuous collision detection, so three guards keep bodies
honest:

- **Stepping that cannot outrun a block** — the fastest dash moves ~16 px per
  90 Hz step against 40 px blocks, so a cube can never jump clean over a wall
  in one step; the only residue is a couple of pixels of contact slop.
- **Deep-overlap recovery** (`resolvePhasing`) — when a block is spawned on top
  of a cube (piano, cage, boulder) or a very fast step resolves the wrong way,
  the scene searches outward from the cube for the nearest spot that is clear
  and drops it there, killing only the velocity that pointed into the wall. It
  no longer nudges along a single axis, which used to ping-pong a cube between
  neighbouring blocks.
- **Cube-vs-cube separation** — two cubes that overlap by more than a few
  pixels are pushed apart along their shallowest axis, so they can never fuse
  into one or pass through each other on a head-on dash.

Measured with the in-page probe (`window.__ff`): block penetration stays under
~2 px while idle, running, jumping and dashing, and cube-vs-cube overlap stays
under ~1 px across arenas 3, 8 and 10.

## Rules

- Damage is only ever dealt by weapons (projectiles, beams, the jet body
  check) and by blocks that are already `damaged` — no contact damage.
- Per-shot numbers live in `src/game/constants.ts` (`WEAPON_SPECS`); the
  balance test keeps spec DPS inside 24–42, weight inside 0.90–1.20 and
  energy cost at or below 45 for all twelve weapons.
- Every weapon must keep a distinct `archetype` — enforced by
  `src/game/rules.test.ts` ("every weapon has its own firing archetype").

## Ammo / energy recharge (per weapon)

The bar is shared by shooting and dashing, but **every weapon recharges at its
own rate** — derived from that weapon's own factors in
`deriveEnergyProfile()` (`src/game/rules.ts`):

```
discharge  = energyCost * 1000 / cooldownMs          // energy/sec while held
margin     = 1.38 - 0.35 * (weight - 1)              // heavier = smaller deficit
regen      = clamp(discharge / margin, 20, 34)       // energy/sec while moving
idleRegen  = regen * 1.21                            // standing still
delay      = clamp(cooldownMs * 0.2 + 40, 90, 280)   // pause before recovery
```

Because `margin > 1`, **holding fire always out-spends recharge** (the bar is a
real resource), but never by more than ~45 %, so short taps recover in a couple
of seconds. Heavy weapons get a smaller deficit and a longer pause: they fire
slowly and mostly spend the bar on dashes, while spray weapons restart almost
immediately after you let go.

| Weapon | Cost | Cooldown | Discharge | Regen (move) | Regen (idle) | Delay | Full refill | Time per dash (28) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Duelist Sidearm | 18 | 620 ms | 29.0/s | 20.7/s | 25.1/s | 164 ms | 4.83 s | 1.35 s |
| Rattle SMG | 4.5 | 140 ms | 32.1/s | 23.0/s | 27.9/s | 90 ms | 4.35 s | 1.22 s |
| Rail Sniper | 32 | 960 ms | 33.3/s | 24.5/s | 29.7/s | 232 ms | 4.08 s | 1.14 s |
| Burner | 3.2 | 90 ms | 35.6/s | 25.9/s | 31.4/s | 90 ms | 3.86 s | 1.08 s |
| Bouncy Plasma | 14 | 490 ms | 28.6/s | 20.5/s | 24.9/s | 138 ms | 4.88 s | 1.37 s |
| Boulder Cannon | 26 | 860 ms | 30.2/s | 22.4/s | 27.2/s | 212 ms | 4.46 s | 1.25 s |
| Grand Piano | 42 | 1120 ms | 37.5/s | 28.2/s | 34.2/s | 264 ms | 3.55 s | 0.99 s |
| Cage Launcher | 20 | 650 ms | 30.8/s | 22.4/s | 27.2/s | 170 ms | 4.46 s | 1.25 s |
| Jet Arrow | 26 | 680 ms | 38.2/s | 27.2/s | 33.0/s | 176 ms | 3.68 s | 1.03 s |
| Rocket Launcher | 38 | 1020 ms | 37.3/s | 27.7/s | 33.6/s | 244 ms | 3.61 s | 1.01 s |
| Laser Cannon | 35 | 1000 ms | 35.0/s | 25.8/s | 31.3/s | 240 ms | 3.88 s | 1.09 s |
| Crystal Staff | 34 | 980 ms | 34.7/s | 25.1/s | 30.5/s | 236 ms | 3.98 s | 1.12 s |

Dashing spends 28 energy and forces a recovery pause of
`max(150 ms, 0.75 * delay)`, so heavy kits are punished a little more for
dash-spamming. The HUD tagline under each HP bar shows the live rate
(`... · REC 23/S`).

Guardrails in `src/game/rules.test.ts`: regen stays inside 20–34 /s, delay
inside 90–280 ms, drain margin inside 1.15–1.45, full refill inside 2.9–4.9 s,
and `discharge > idleRegen` for every weapon (no infinite ammo).

## Sprite art

Every weapon sprite is hand-placed pixel art, not vector shapes: each one is a
character grid in `src/game/textures.ts` (`WEAPONS` table) rendered by
`drawPixelSprite()` at 2 design px per art pixel, with an automatic 1-pixel
black outline. Empty padding is trimmed off every grid when the texture is
built, so the sprite *is* the art and its barrel length can be measured exactly.
Silhouettes are chosen to be readable at gameplay size (~30-90 px wide):

| Weapon | Silhouette |
| --- | --- |
| Duelist Sidearm | Stubby pistol: slide, trigger frame, cyan muzzle |
| Rattle SMG | Boxy receiver, stub barrel, long magazine, wood stock |
| Rail Sniper | Scope block, thin receiver, very long rail barrel |
| Burner | Banded fuel tank, hose, fat nozzle with pilot spark |
| Bouncy Plasma | Open ring cradle holding a live green orb |
| Boulder Cannon | Chunky barrel with a round rock loaded above the muzzle |
| Grand Piano | Lid, body, keyboard, three legs |
| Cage Launcher | Frame rails with a barred cage seated on top |
| Jet Arrow | Dart body, swept fins, cyan thruster at the tail |
| Laser Cannon | Coil rings along a barrel, bright emitter lens |
| Rocket Launcher | Fat tube, hazard bands, conical warhead |
| Crystal Staff | Wooden shaft ending in a floating cyan shard |

### How a weapon is held

Each weapon has a **grip** (`WEAPON_HOLD` in `ArenaScene.ts`) expressed as a
fraction of its own sprite, and the sprite's origin is pinned to that grip. The
grip is then placed at the fighter's hands — the back of the weapon sits just
inside the cube's edge, out along the aim direction — so the barrel extends
forward from the cube instead of the sprite being centred on (and half hidden
by) it.

- Guns use the full `0.85` scale; the compact items (piano, boulder, plasma,
  cage) are drawn at `0.60-0.66` and pushed out a little further so they read as
  carried objects rather than a second cube.
- The hands hang 14 px to the side of the aim line, growing to 26 px as the aim
  goes vertical, so a rifle aimed at the ceiling is held beside the face rather
  than over the visor.
- Muzzle flashes are drawn at the true barrel tip (grip + remaining sprite
  width); projectiles still spawn 26 px from the body centre so a round can
  never appear on the far side of a wall hugging the fighter.
