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
| Jet Arrow | `thrust` | No projectile: **you become the projectile** (340 ms dash, 27 on contact) | Gap-close, body-check, or escape over a pit |
| Rocket Launcher | `rocket` | Splash damage in a 135 px blast + **launch kick**: fire downward to rocket-jump | Use the floor to reposition; splash works around corners |
| Laser Cannon | `beam` | Instant piercing lance that **lingers ~300 ms** as a hot wall (extra hit for anyone who walks into it) | Deny a lane, then punish the dodge |
| Crystal Staff | `homing` | Slow crystal that **steers toward the opponent** (3.6 rad/s turn cap, 1.9 s life) | Fire around cover and let it curve back |

## Rules

- Damage is only ever dealt by weapons (projectiles, beams, the jet body
  check) and by blocks that are already `damaged` — no contact damage.
- Per-shot numbers live in `src/game/constants.ts` (`WEAPON_SPECS`); the
  balance test keeps spec DPS inside 24–42, weight inside 0.90–1.20 and
  energy cost at or below 45 for all twelve weapons.
- Every weapon must keep a distinct `archetype` — enforced by
  `src/game/rules.test.ts` ("every weapon has its own firing archetype").
