/**
 * Deterministic headless movement probe for Physics Fight.
 *
 * Boots the game in headless Chromium, pauses the Phaser loop, then drives the
 * scene's fixed 90 Hz physics step by hand so movement can be measured and
 * screenshotted reproducibly.
 *
 * Usage:
 *   node tools/probe.mjs <scenario> [--arena=N] [--out=dir] [--shots] [--label=name]
 *
 * Scenarios: run, brake, jump, walljump, edge, ice, dash
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';

const args = process.argv.slice(2);
const scenario = args.find((a) => !a.startsWith('--')) ?? 'run';
const flag = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const outDir = flag('out', '/tmp/ff-probe');
const label = flag('label', scenario);
const wantShots = args.includes('--shots');
const arena = Number(
  flag('arena', { walljump: 7, edge: 9, ice: 2, dash: 3 }[scenario] ?? 1)
);

const page_url = `http://127.0.0.1:3000/?autostart=1&arena=${arena}&debug=1&p1w=handgun&p2w=handgun`;
await mkdir(outDir, { recursive: true });

const browser = await puppeteer.launch({
  args: [
    ...chromium.args,
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--mute-audio',
  ],
  defaultViewport: { width: 1280, height: 720 },
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  env: { ...process.env, LD_LIBRARY_PATH: '/tmp/nssstub' },
  protocolTimeout: 180000,
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERR:', e.message));

await page.goto(page_url, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__ff && window.__ff.p1, { timeout: 30000 });

await page.evaluate(() => {
  const s = window.__ff;
  s.scene.pause();
  const S = 1000 / 90; // fixed physics step in ms
  const keys = s.keys;
  window.__probe = {
    rows: [],
    t: 0,
    record() {
      const f = s.p1;
      const b = f.body;
      const g = s.p2;
      const gb = g.body;
      window.__probe.rows.push({
        t: Math.round(window.__probe.t),
        x: +b.position.x.toFixed(2),
        y: +b.position.y.toFixed(2),
        vx: +b.velocity.x.toFixed(3),
        vy: +b.velocity.y.toFixed(3),
        grounded: f.groundedFrames > 0 || f.coyoteMs > 0,
        floor: f.onSolidFloor,
        surface: f.surfaceKind,
        coyote: Math.round(f.coyoteMs),
        buf: Math.round(f.jumpBufferMs),
        leave: Math.round(f.jumpLeaveMs),
        hold: Math.round(f.jumpHoldMs),
        angle: +b.angle.toFixed(3),
        p2x: +gb.position.x.toFixed(2),
        p2y: +gb.position.y.toFixed(2),
        p2vx: +gb.velocity.x.toFixed(3),
        p2vy: +gb.velocity.y.toFixed(3),
        p1hp: f.hp,
        p2hp: g.hp,
      });
    },
    /** steps n frames, keys = {left,right,up,down}, press = {jump,dash,shoot} */
    step(n, keysIn = {}, press = {}) {
      keys.p1Left.isDown = !!keysIn.left;
      keys.p1Right.isDown = !!keysIn.right;
      keys.p1Up.isDown = !!keysIn.up;
      keys.p1Down.isDown = !!keysIn.down;
      keys.p1Shoot.isDown = !!keysIn.shoot;
      for (let i = 0; i < n; i++) {
        if (press.jump && i === 0) s.latchP1.upJust = true;
        if (press.dash && i === 0) s.latchP1.dashJust = true;
        if (press.shoot && i === 0) s.latchP1.shootJust = true;
        s.update(0, S);
        window.__probe.t += S;
        window.__probe.record();
      }
      return window.__probe.rows;
    },
    state() {
      const f = s.p1;
      return {
        x: f.body.position.x,
        y: f.body.position.y,
        hp: f.hp,
        energy: f.energy,
        grounded: f.groundedFrames > 0 || f.coyoteMs > 0,
      };
    },
  };
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FPS = 90;
const ms = (n) => Math.round((n / 1000) * FPS);
const step = (durationMs, keys = {}, press = {}) =>
  page.evaluate((n, k, p) => window.__probe.step(n, k, p), ms(durationMs), keys, press);
const shot = async (name) => {
  if (wantShots) {
    await sleep(120);
    await page.screenshot({ path: path.join(outDir, `${label}-${name}.png`) });
  }
};

let rows = [];
const fetchRows = () => page.evaluate(() => window.__probe.rows);

if (scenario === 'run') {
  rows = await step(420, { right: true });
  await shot('a-run');
  rows = await step(300, { right: true });
  await shot('b-sprint');
} else if (scenario === 'brake') {
  rows = await step(500, { right: true });
  await shot('a-before-brake');
  rows = await step(120, {});
  await shot('b-braking');
  rows = await step(500, {});
  await shot('c-stopped');
} else if (scenario === 'jump') {
  rows = await step(90, { up: true }, { jump: true });
  await shot('a-tap-hop');
  rows = await step(700, {});
  await shot('b-landed');
  rows = await step(250, { right: true });
  rows = await step(260, { right: true, up: true }, { jump: true });
  await shot('c-full-jump');
  rows = await step(500, { right: true });
  await shot('d-after-jump');
} else if (scenario === 'walljump') {
  rows = await step(900, { right: true });
  await shot('a-against-wall');
  // Ground jump up along the wall, then kick off it mid-air.
  rows = await step(220, { right: true, up: true }, { jump: true });
  await shot('b-wall-rising');
  rows = await step(160, { right: true });
  await shot('c-wall-slide');
  rows = await step(40, { right: true, up: true }, { jump: true });
  await shot('d-wall-kick');
  rows = await step(450, {});
  await shot('e-landed');
} else if (scenario === 'edge') {
  rows = await step(500, { right: true });
  await shot('a-approach');
  rows = await step(500, { right: true });
  await shot('b-over-edge');
  rows = await step(700, {});
  await shot('c-falling');
} else if (scenario === 'ice') {
  rows = await step(400, { right: true });
  await shot('a-ice-run');
  rows = await step(60, {});
  rows = await step(700, {});
  await shot('b-ice-slide');
} else if (scenario === 'climb') {
  // Start on the bedrock floor beside the 3-block deck and jump onto it.
  await page.evaluate(() => {
    const s = window.__ff;
    window.__climbStart = null;
    s.matter.body.setPosition(s.p1.body, { x: 120, y: 660 });
    s.p1.body.velocity.x = 0;
    s.p1.body.velocity.y = 0;
  });
  rows = await step(300, {});
  await shot('a-floor');
  const floorY = await page.evaluate(() => window.__ff.p1.body.position.y);
  rows = await step(420, { right: true, up: true }, { jump: true });
  await shot('b-rising');
  rows = await step(400, { right: true });
  await shot('c-landed');
  const endY = await page.evaluate(() => window.__ff.p1.body.position.y);
  console.log('climb check: floor y', floorY.toFixed(1), '→ end y', endY.toFixed(1), 'rise', (floorY - endY).toFixed(1));
} else if (scenario === 'stress') {
  // Movement soak: run, jump, dash and reverse for ~7 simulated seconds.
  for (let i = 0; i < 6; i++) {
    rows = await step(200, { right: i % 2 === 0, left: i % 2 === 1 });
    rows = await step(220, { right: i % 2 === 0, left: i % 2 === 1, up: true }, { jump: true });
    rows = await step(120, { right: i % 2 === 0, left: i % 2 === 1 }, { dash: true });
  }
  await shot('a-stress');
} else if (scenario === 'push') {
  await page.evaluate(() => {
    const s = window.__ff;
    s.matter.body.setPosition(s.p2.body, {
      x: s.p1.body.position.x + 120,
      y: s.p1.body.position.y,
    });
  });
  rows = await step(700, { right: true });
  await shot('a-push');
  rows = await step(300, { right: true });
  await shot('b-pushed');
} else if (scenario === 'damage') {
  // Damage-source audit: weapons cut HP, physics contacts only shove.
  // NOTE: scenario durations below are milliseconds (the step() helper converts).
  const hp0 = await page.evaluate(() => ({ p1: window.__ff.p1.hp, p2: window.__ff.p2.hp }));

  // 1. Handgun shot at range (weapon damage must still work)
  await page.evaluate(() => {
    const s = window.__ff;
    s.matter.body.setPosition(s.p2.body, {
      x: s.p1.body.position.x + 230,
      y: s.p1.body.position.y,
    });
    s.matter.body.setVelocity(s.p2.body, { x: 0, y: 0 });
  });
  rows = await step(1200, {});
  rows = await step(350, {}, { shoot: true });
  rows = await step(1200, {});
  await shot('a-shot');
  const afterShot = await page.evaluate(() => ({
    hp: window.__ff.p2.hp,
    vx: Math.round(Math.abs(window.__ff.p2.body.velocity.x) * 60),
  }));

  // 2. Drop a loose block right onto P1 (physics impact, no weapon involved)
  await page.evaluate(() => {
    const s = window.__ff;
    const block = s.blocks.find((b) => !b.destroyed && b.body && !b.body.isStatic);
    if (block) {
      s.matter.body.setPosition(block.body, {
        x: s.p1.body.position.x,
        y: s.p1.body.position.y - 140,
      });
      s.matter.body.setVelocity(block.body, { x: 0, y: 10 });
      s.matter.body.setAngle(block.body, 0.35);
    }
  });
  rows = await step(1800, {});
  await shot('b-block-drop');
  const afterBlock = await page.evaluate(() => window.__ff.p1.hp);

  // 3. Dash body-slam into P2: shove only, no HP
  await page.evaluate(() => {
    const s = window.__ff;
    s.matter.body.setPosition(s.p2.body, {
      x: s.p1.body.position.x + 110,
      y: s.p1.body.position.y,
    });
    s.matter.body.setVelocity(s.p2.body, { x: 0, y: 0 });
    s.p1.energy = 100;
    s.p1.dashCooldownMs = 0;
  });
  rows = await step(300, { right: true }, { dash: true });
  rows = await step(1500, { right: true });
  await shot('c-dash-slam');
  const afterSlam = await page.evaluate(() => ({
    hp: window.__ff.p2.hp,
    vx: Math.round(Math.abs(window.__ff.p2.body.velocity.x) * 60),
  }));

  console.log(
    'damage audit | handgun p2',
    hp0.p2,
    '->',
    afterShot.hp,
    '(knock',
    afterShot.vx,
    ') | block drop p1',
    hp0.p1,
    '->',
    afterBlock,
    '| dash slam p2',
    afterShot.hp,
    '->',
    afterSlam.hp,
    '(knock',
    afterSlam.vx,
    ')'
  );
} else if (scenario === 'combat') {
  // Park P2 within handgun range, then land two shots to inspect knockback.
  await page.evaluate(() => {
    const s = window.__ff;
    s.matter.body.setPosition(s.p2.body, {
      x: s.p1.body.position.x + 230,
      y: s.p1.body.position.y,
    });
    s.p2.body.velocity.x = 0;
  });
  rows = await step(120, {});
  rows = await step(30, { shoot: true }, { shoot: true });
  rows = await step(350, {});
  await shot('a-hit');
  rows = await step(30, { shoot: true }, { shoot: true });
  rows = await step(500, {});
  await shot('b-hit2');
} else if (scenario === 'dash') {
  rows = await step(300, { right: true });
  rows = await step(60, { right: true }, { dash: true });
  await shot('a-dash');
  rows = await step(400, { right: true });
  await shot('b-after-dash');
}

const state = await page.evaluate(() => window.__probe.state());
await browser.close();

rows = await (async () => rows)();
const all = JSON.parse(JSON.stringify(rows));
await writeFile(path.join(outDir, `${label}-timeline.json`), JSON.stringify(all));

// ---- metrics ----
const absMax = (k) => +Math.max(...all.map((r) => Math.abs(r[k]))).toFixed(3);
let firstPeak = null;
const peakVx = Math.max(...all.map((r) => Math.abs(r.vx)));
for (let i = 0; i < all.length; i++) {
  if (Math.abs(all[i].vx) >= peakVx * 0.9) {
    firstPeak = all[i].t;
    break;
  }
}
const groundedFlips = all.reduce(
  (n, r, i) => (i > 0 && r.grounded !== all[i - 1].grounded ? n + 1 : n),
  0
);
const summary = {
  label,
  scenario,
  arena,
  frames: all.length,
  peakSpeedUnits: absMax('vx'),
  peakVxPxPerSec: +(absMax('vx') * 60).toFixed(0),
  peakVyPxPerSec: +(absMax('vy') * 60).toFixed(0),
  msTo90pctSpeed: firstPeak,
  groundedFlips,
  maxAirGapPx: +(Math.max(...all.map((r) => r.y)) - Math.min(...all.map((r) => r.y))).toFixed(0),
  end: state,
  hp: state.hp,
  p2PeakVxPxPerSec: +(Math.max(...all.map((r) => Math.abs(r.p2vx))) * 60).toFixed(0),
  p2HpLost: +(120 - Math.min(...all.map((r) => r.p2hp))).toFixed(0),
};
console.log(JSON.stringify(summary, null, 2));

const buckets = [];
let bucket = null;
for (const r of all) {
  const b = Math.floor(r.t / 50);
  if (!bucket || bucket.bucket !== b) {
    bucket = { ...r, bucket: b };
    buckets.push(bucket);
  } else Object.assign(bucket, r);
}
console.table(
  buckets.map((r) => ({
    t: r.t,
    x: r.x,
    y: r.y,
    vx: r.vx,
    vy: r.vy,
    grounded: r.grounded,
  }))
);
