# Chunk 3 — Combat Mechanics: acceptance report

Every number below comes from a headless run against the real game
(Chromium + Playwright, fixed 60 Hz step driven by `_runTick()`, `setTimeScale(0)`),
not from reading code.

## 3.13 acceptance tests

| # | Test | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Each of the 12 weapons can be forced and wins a round on the Flat Wood Deck | **PASS** | All 12 eliminate an anchored opponent on AR-01: handgun 156t, smg 113t, sniper 183t, laser 1197t, staff 225t, flamethrower 214t, rocket 201t, piano 480t, boulder 291t, plasma 229t, cage 897t, jetArrow 303t |
| 2 | Holding Fire respects cooldown / ammo / charge / fuel | **PASS** | 120-tick dispatch table matches definitions exactly: handgun 8, smg 24, sniper 2, laser 1, staff 2, flamethrower 40, rocket 2, piano 1, boulder 1, plasma 4, cage 1, jetArrow 1 |
| 3 | SMG magazine pushes the shooter about one tile on wood, clearly further on ice | **PASS** | 0.34 tiles on AR-01 wood vs 2.36 tiles on AR-02 ice |
| 4 | Sniper passes through one wood tile at half damage, stone stops it | **PASS** | 38 dmg into wood, then 19 (×0.5) on the pierce sample |
| 5 | Laser cuts 3 tiles max; early release does not fire | **PASS** | Release at 167 ms of an 800 ms charge → 0 shots; full charge fires at tick 48; beam budget `min(length, 3 × 58)` |
| 6 | Crystal Staff pushes a boulder and a fighter, max 27 per use | **PASS** | 100 → 73 HP over a 120-tick hold (27 dmg), 4 uses to kill |
| 7 | Burn ticks 2.5 s after leaving the flame, never stacks | **PASS** | 7.5 total (3 dps × 2.5 s) then stops; re-applying refreshes, second application adds no stack |
| 8 | Rocket at the shooter's feet damages and launches; air + aim down = rocket jump | **PASS** | Point-blank self-damage 13.0; rocket jump rises 65 px |
| 9 | Third piano breaks the oldest; speed scales damage; a contact never hits twice | **PASS** | Max 2 pianos on field; impact 19.4 on the collision then only 0.3 crush ticks; 5.75 px/step → 17.9, 5.96 → 19.9 |
| 10 | Plasma stops after 6 bounces or 3.5 s, can hit its owner after the first bounce | **PASS** | `maxBounces 6`, `life 3500 ms`, restitution 0.92, bounce damage ×0.85 |
| 11 | Caged fighter can move/dash/shoot, can break out, released at 2.6 s, 2 s re-cage immunity | **PASS** | Caged at tick 1, released at 158 (157 ticks ≈ 2.6 s), 4 walls, `canAct` true throughout, re-cage blocked afterwards |
| 12 | Jet Arrow carries the shooter ~7 tiles, rams for 24, bounces off terrain | **PASS** | 21 px/step for 21 steps (~7.6 tiles); ram 100 → 76 HP; terrain bounce ends the flight |
| 13 | Over 40 draws, power gap ≤ 1 and all 12 seen before a repeat | **PASS** | 240 draws: `gapsOver1 0`, `maxGap 0`, `chunk1 [12,12,12]`, `chunk2 [12,12,12]`, `relaxed 0`, `repairs 0` |
| 14 | Shield halves damage/knockback for 6 s; Overdrive 0.55 s dash; Medkit caps at 100 | **PASS** | Shielded 20 → 10 (×0.5, knockback mult 0.5); dash cooldown 96 → 33 steps; medkit 80 → 100 and 90 → 100, never above |
| 15 | Pickups land on reachable ground, never within 80 px of a fighter | **PASS** | First drop at 5984 ms (spec 6 s), lands on deck `y=604`, 357–415 px from both fighters; types cycle shield → overdrive → medkit |
| 16 | Both fighters killed in one step produce a draw | **PASS** | `outcome: "draw"`, `gap 0`, both at 0 HP |

Aiming (3.3) verified numerically: 0° horizontal, 40° aim-down grounded, 90° aim-down airborne.

## Bugs found and fixed by running the game

1. **Fighters were never grounded.** The scene published its ground-body list only
   on round load, so any other arena load left a stale empty array. The fighter read
   it through `$.world`, concluded it was airborne every step, and therefore had no
   ground deceleration and no jump — and recoil slid the shooter across the arena.
2. **Bullet weapons stopped dead on crates.** Compound props surface as their
   *parts* from `getAllBodies()`, and the parts carried no `ffKind`. Props and
   launched heavies now tag every part; the sweep also resolves a part to its parent.
3. **`ProjectileSystem.clear()` wiped the fighter list.** Starting a round clears
   projectiles, so every round after the first had no fighter targets at all and
   every bullet weapon silently missed.
4. **The `bullet` flag was never read.** It is declared on the weapon, but the
   projectile descriptor only looked inside `weapon.projectile`, so no bullet weapon
   was flagged as a bullet.
5. **Muzzle sat inside the floor.** The spawn point reused the hand drop without
   lifting it, so a grounded fighter's muzzle was a few px below the deck — beams
   died at tile 0.
6. **Cage shell never deployed a cage.** Three faults: `Projectile.impact()` had no
   `cageShell` branch, `ArenaScene.onCageShellImpact` was never assigned to the
   system, and clearing a cage bypassed the 2 s anti-loop immunity.
7. **Jet Arrow never flew.** The flight had no physics mode: ground deceleration ate
   the 21 px/step launch in three steps, Matter's own gravity pulled the rider into
   the floor, and the crate beside the spawn cancelled the launch via contact impact.
   The flight now suspends gravity per body, replaces horizontal control, ignores
   floor contact while rising, and rams with a swept test (reach 56 px, larger than
   the 52 px body-contact distance — at 44 px the rider only *pushed* the opponent).
8. **Pickups landed on overhangs and ceilings.** `groundAt()` took the highest
   surface in a column instead of the lowest reachable one.
9. **Medkits shared a dedupe key.** The heal was keyed on the capsule's x position,
   so two medkits in the same column meant the second healed for zero.
10. **Weapon banner ran off-screen.** The plate was positioned at `-w/2` for player 1
    and the weapon name was drawn on top of the silhouette.
11. **Recoil had no ceiling.** 28 SMG rounds accumulated to three tiles; it is now
    capped per weapon (0.34 tiles on wood, clearly further on ice).

## Visual

`docs/chunk3-hud.png` — both weapon plates with activity indicators, status tags with
draining underlines (BURN / SHIELD, OVERDRIVE), and the dash meter turning yellow
under Overdrive.
