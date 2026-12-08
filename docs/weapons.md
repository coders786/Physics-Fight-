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
| Grand Piano | `drop` | **Hurled** along your aim as a real 300 kg body: it tumbles under full gravity and crushes what it lands on (aim steeply down to drop it instead) | Throw it flat to bowl through cover, or lob it onto a camped opponent |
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

## Physics of the world

- **Dashes are launches.** `MOVE.dashSpeed = 19.5` for `dashMs = 250` carries a
  cube ~290 px, the momentum is kept afterwards (`maxMomentum` 22), and a jump
  pressed during the dash gets a `1.24x` boost, so dash → jump clears most of
  an arena in one arc. Diagonal dashes trade `0.92` of their speed for lift.
- **Projectiles have their own weight.** Every round carries a gravity
  multiplier (`gravityScale`): sidearm/SMG rounds `0.14`/`0.18` (a visible drop
  over a long shot), rail slug `0.06`, rocket `0.16`, plasma `0.45`, cage
  `0.70`, boulder and piano `1.0`, homing crystal `0` (it flies). Matter applies
  world gravity to every body, so the difference is subtracted back per substep
  by `projectileGravityCompensation()`.
- **Heavy objects roll and crush.** The piano and boulder spin to match their
  travel and deal `computeWeightSquash()` damage to whatever they land on, so a
  thrown piano breaks the deck it hits.
- **Structures carry only so much load.** Block-on-block impacts damage the
  board underneath in proportion to the momentum absorbed, so a bridge sags and
  collapses once a support is knocked out.
- **Not everything breaks.** Wood has 96 HP, snow 62, ice 48 and stone 150, and
  anchored/pillar stone is **bedrock**: it cracks and shakes but is never
  deleted, so cover cannot be erased by ammo alone.

## Any screen

- `Scale.RESIZE` + an aspect-fit camera keep the whole arena visible from a
  4:3 monitor to a 21:9 ultrawide to a portrait phone; the backdrop paints the
  margin (sky + skyline above, earth strata below) instead of letterbox bars.
- On touch devices `TouchControls` adds two mirrored clusters (a four-way pad
  plus FIRE and DASH, one per fighter) sized in screen pixels and divided by the
  camera zoom, so the same build is playable on a phone, tablet or touchscreen
  laptop. Keyboard input still works at the same time — the two are merged into
  one virtual controller per fighter.

## Rules

- Damage is only ever dealt by weapons (projectiles, beams, the jet body
  check) and by blocks that are already `damaged` — no contact damage.
- Per-shot numbers live in `src/game/constants.ts` (`WEAPON_SPECS`); the
  balance test keeps spec DPS inside 24–42, weight inside 0.90–1.20 and
  energy cost at or below 45 for all twelve weapons.
- Every weapon must keep a distinct `archetype` — enforced by
  `src/game/rules.test.ts` ("every weapon has its own firing archetype").
- **Your own round can never hurt you.** Every projectile carries its `ownerId`;
  hits from that owner are shrugged off entirely, and a rocket blast skips its
  shooter, so a piano dropped on your own head only shoves you around. Aim is
  still the opponent's problem: friendly-fire immunity is one-way.
- Rounds are born **outside** the fighter: the spawn point is pushed out along
  the firing line until the whole round clears the cube, so a plasma orb or a
  piano never starts half-inside its owner.
- Bouncy Plasma is a genuine pinball: restitution `0.97`, a third of gravity and
  no friction, so it ricochets off floors, walls and blocks, charging up ~9% per
  bounce (and getting visibly hotter as it does).
- Floor drops are rare: one pickup exists at a time and a new one falls about
  every 15–21 s (11 s after the round starts).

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
| Duelist Sidearm | 20 | 620 ms | 32.3/s | 23.0/s | 27.8/s | 164 ms | 4.35 s | 0.15 s |
| Rattle SMG | 5 | 140 ms | 35.7/s | 25.6/s | 31.0/s | 90 ms | 3.91 s | 0.15 s |
| Rail Sniper | 36 | 960 ms | 37.5/s | 27.6/s | 33.4/s | 232 ms | 3.62 s | 0.17 s |
| Burner | 3.4 | 90 ms | 37.8/s | 27.5/s | 33.3/s | 90 ms | 3.64 s | 0.15 s |
| Bouncy Plasma | 16 | 490 ms | 32.7/s | 23.4/s | 28.3/s | 138 ms | 4.27 s | 0.15 s |
| Boulder Cannon | 34 | 860 ms | 39.5/s | 29.2/s | 35.3/s | 212 ms | 3.42 s | 0.16 s |
| Grand Piano | 45 | 1120 ms | 40.2/s | 30.7/s | 37.1/s | 264 ms | 3.26 s | 0.20 s |
| Cage Launcher | 22 | 650 ms | 33.8/s | 24.7/s | 29.9/s | 170 ms | 4.05 s | 0.15 s |
| Jet Arrow | 30 | 680 ms | 44.1/s | 31.4/s | 38.0/s | 176 ms | 3.18 s | 0.15 s |
| Rocket Launcher | 45 | 1020 ms | 44.1/s | 32.8/s | 39.7/s | 244 ms | 3.05 s | 0.18 s |
| Laser Cannon | 40 | 1000 ms | 40.0/s | 29.4/s | 35.6/s | 240 ms | 3.40 s | 0.18 s |
| Crystal Staff | 39 | 980 ms | 39.8/s | 28.8/s | 34.8/s | 236 ms | 3.47 s | 0.18 s |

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
black outline. In those grids `#` means "the dark outline colour" and `.` means
empty — `#` used to be skipped entirely, which punched see-through holes through
every trigger, frame and shadow, so the guns read as loose sketches with the sky
showing through them. Empty padding is trimmed off every grid when the texture is
built, so the sprite *is* the art and its barrel length can be measured exactly.
Silhouettes are chosen to be readable at gameplay size (~50-105 px wide):

| Weapon | Silhouette |
| --- | --- |
| Duelist Sidearm | Stubby pistol: slide, trigger frame, cyan muzzle |
| Rattle SMG | Boxy receiver, stub barrel, long magazine, wood stock |
| Rail Sniper | Scope block, thin receiver, very long rail barrel |
| Burner | Banded fuel tank, hose, fat nozzle with pilot spark |
| Bouncy Plasma | Open ring cradle holding a live green orb |
| Boulder Cannon | Chunky barrel with a round rock loaded above the muzzle |
| Grand Piano | Propped lid (the diagonal wedge), body, white keyboard, legs |
| Cage Launcher | Frame rails with a barred cage seated on top |
| Jet Arrow | Dart body, swept fins, cyan thruster at the tail |
| Laser Cannon | Coil rings along a barrel, bright emitter lens |
| Rocket Launcher | Fat tube, hazard bands, conical warhead; its round is a pixel-art rocket (red nose, swept fins, exhaust) under thrust, so it flies dead level |
| Crystal Staff | Wooden shaft ending in a floating cyan shard |

### How a weapon is held

Each weapon has a **grip** (`WEAPON_HOLD` in `ArenaScene.ts`) expressed as a
fraction of its own sprite, and the sprite's origin is pinned to that grip. The
grip is then placed at the fighter's hands — the back of the weapon starts just
outside the cube's edge, out along the aim direction — so the weapon is carried
beside the fighter instead of the sprite being centred on (and half hidden by)
it.

- Every weapon is drawn at a **fixed on-screen length** (`WEAPON_DRAWN_WIDTH`),
  not a fixed texture scale. The fighter cube is 48 px, and the arsenal runs
  from 46 px (sidearm) to 92 px (sniper), so nothing is ever smaller than the
  cube carrying it.

  | Weapon | Drawn length | Weapon | Drawn length |
  | --- | --- | --- | --- |
  | Duelist Sidearm | 52 px | Grand Piano | 82 px |
  | Rattle SMG | 68 px | Cage Launcher | 62 px |
  | Rail Sniper | 104 px | Jet Arrow | 74 px |
  | Burner | 84 px | Laser Cannon | 94 px |
  | Bouncy Plasma | 60 px | Rocket Launcher | 92 px |
  | Boulder Cannon | 66 px | Crystal Staff | 96 px |

  Every length is 1.08x - 2.17x the 48 px cube, and the blades are lit with
  lighter mid-tones so they read against the teal sky and the wooden cover. `tools/weapon-sheet.mjs`
  regenerates `img/weapons-sheet.png`, a contact sheet of the whole arsenal at
  in-game proportions plus a strip of the rounds in flight (run it against a
  live `npm run dev`).

  ![The arsenal](img/weapons-sheet.png)

  (Scaling by texture instead - `0.6-0.85` of a 24-48 px sprite - is what once
  made a "grand piano" 36 px wide and the whole arsenal look absent.)

  ![Held piano before and after resizing](img/weapons-sizing.png)
- The back of every weapon starts 32 px out along the aim line - 8 px clear of
  the cube's 24 px half-width, so the sprite is *beside* the fighter with a gap
  instead of painted across its face.
- The hands hang 14 px to the side of the aim line, growing to 26 px as the aim
  goes vertical, so a rifle aimed at the ceiling is held beside the face rather
  than over the visor. Tall items are lifted so their bottom edge never drops
  more than 26 px below the cube's centre - a held piano grazes the floor
  instead of sinking through it.
- Muzzle flashes are drawn at the true barrel tip (grip + remaining sprite
  width). Rounds spawn on that line too, far enough out that the whole round
  clears the cube (`48/2 + round radius + 3`), stepping back towards the fighter
  if the ideal spot would be inside terrain - so a fired piano never appears
  half-buried in its own owner.
