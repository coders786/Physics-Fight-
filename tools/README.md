# Headless motion probe

`tools/probe.mjs` boots the real game in headless Chromium, pauses the arena and
drives `ArenaScene.update()` frame by frame, so movement feel can be measured
instead of guessed. It records a JSON timeline plus optional screenshots.

## Requirements

`puppeteer-core` and `@sparticuz/chromium` are dev dependencies, and the dev
server must already be running:

```bash
npm run dev            # http://127.0.0.1:3000
```

## Usage

```bash
node tools/probe.mjs <scenario> [--arena=N] [--out=dir] [--label=name] [--shots]
```

| scenario   | what it measures |
| ---------- | ---------------- |
| `run`      | top speed, time to 90% speed, seam stutter on the flat deck |
| `brake`    | stopping distance / time from full speed |
| `jump`     | tap hop vs held jump, apex, landing |
| `walljump` | wall-slide contact, wall kick velocity, recovery |
| `climb`    | ground-floor jump onto a 3-block deck (traversal check) |
| `ice`      | ice acceleration and slide-out distance |
| `dash`     | dash burst speed and energy cost |
| `push`     | fighter-vs-fighter shoving weight feel |
| `combat`   | one projectile hit: damage + knockback |
| `damage`   | damage-source audit: weapon hit vs block drop vs dash slam |
| `edge`     | centre-of-mass ledge fall / pit death |
| `stress`   | movement soak: run, jump, dash, reverse |

Durations passed to the internal `step()` helper are **milliseconds** (it converts
at 90 Hz), so `step(1200)` is ~108 physics frames.

Each run prints a summary (speeds in Matter units *and* px/s) and, with `--out`,
writes `${label}-summary.json` and `${label}-timeline.json`. `--shots` also saves
frames at the interesting moments.

Units: Matter velocities are 60 Hz-normalised, so `1 unit = 60 px/s`. Ground run
speed is `4.3` units (`258 px/s`), dash `15.5` units (`929 px/s`), held jump
`14.4` units (`864 px/s`) against gravity `1.9` (`1900 px/s²`), which clears a
three-block deck (174 px).
