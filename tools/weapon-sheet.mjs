/**
 * Renders docs/img/weapons-sheet.png: every held weapon at in-game proportions
 * next to the fighter cube that carries it.
 *
 *   npm run dev          # in another shell
 *   node tools/weapon-sheet.mjs
 *
 * Art, drawn lengths, damage and energy costs are all read from the source at
 * run time, so the sheet can never drift from the game.
 */
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const consts = fs.readFileSync('src/game/constants.ts', 'utf8');
const scene = fs.readFileSync('src/game/scenes/ArenaScene.ts', 'utf8');

const weapons = [];
const blocks = consts.split("{\n    id: '").slice(1);
for (const b of blocks) {
  const id = b.slice(0, b.indexOf("'"));
  const name = (b.match(/name: '([^']+)'/) || [])[1];
  const tagline = (b.match(/tagline: '([^']+)'/) || [])[1];
  const damage = Number((b.match(/damage: (\d+)/) || [])[1]);
  const cost = Number((b.match(/energyCost: ([\d.]+)/) || [])[1]);
  if (id && name && tagline) weapons.push({ id, name, tagline, damage, cost });
}
const drawnBlock = scene.slice(scene.indexOf('const WEAPON_DRAWN_WIDTH'));
for (const w of weapons) {
  const m = drawnBlock.match(new RegExp(`${w.id}: (\\d+)`));
  w.drawnWidth = m ? Number(m[1]) : 0;
}
if (weapons.length !== 12) throw new Error(`expected 12 weapons, parsed ${weapons.length}`);
console.log(weapons.map((w) => `  ${w.id.padEnd(13)} ${w.drawnWidth} px  ${w.name}`).join('\n'));

const exe = await chromium.executablePath();
const browser = await puppeteer.launch({
  args: [...chromium.args, '--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
  executablePath: exe, headless: 'shell',
  env: { ...process.env, LD_LIBRARY_PATH: '/tmp/nssstub' },
});
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 1000 });
await page.goto('http://127.0.0.1:3000/?autostart=1&arena=3&debug=1', { waitUntil: 'networkidle2', timeout: 60000 });
await page.waitForFunction("document.body.dataset.state === 'playing'", { timeout: 40000 });
await new Promise((r) => setTimeout(r, 800));

const dataUrl = await page.evaluate((weapons) => {
  const ff = window.__ff;
  const S = 2;
  const CUBE = 48 * S;
  const CARD_W = 640;
  const CARD_H = 250;
  const PAD = 28;
  const cols = 2;
  const rows = Math.ceil(weapons.length / cols);
  const titleH = 138;
  const W = PAD + cols * CARD_W + PAD;
  const H = titleH + rows * CARD_H + PAD + 150;
  const cv = document.createElement('canvas');
  cv.width = W * 1.5;
  cv.height = H * 1.5;
  const ctx = cv.getContext('2d');
  ctx.scale(1.5, 1.5);

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#12282c');
  bg.addColorStop(1, '#080c0e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#e9f6f4';
  ctx.font = 'bold 40px sans-serif';
  ctx.fillText('PHYSICS FIGHT', PAD, 56);
  ctx.fillStyle = '#54e0cf';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('THE ARSENAL - all twelve held weapons', PAD, 90);
  ctx.fillStyle = '#8fb3b0';
  ctx.font = '15px sans-serif';
  ctx.fillText('Drawn at 2x next to the fighter cube that carries them. Every weapon is 1.0-2.2x the cube long, so none is smaller than the fighter.', PAD, 118);

  weapons.forEach((w, i) => {
    const cx = PAD + (i % cols) * CARD_W;
    const cy = titleH + Math.floor(i / cols) * CARD_H;
    const cw = CARD_W - 22;
    const ch = CARD_H - 18;

    // accent bar
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.strokeStyle = 'rgba(84,224,207,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(cx, cy, cw, ch, 14);
    ctx.fill();
    ctx.stroke();

    // fighter reference
    const cubeX = cx + 24;
    const cubeY = cy + 22;
    ctx.fillStyle = '#7b74e8';
    ctx.strokeStyle = '#05070a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(cubeX, cubeY, CUBE, CUBE, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#05070a';
    ctx.fillRect(cubeX + 9 * S, cubeY + 10 * S, 4 * S, 4 * S);
    ctx.fillRect(cubeX + 20 * S, cubeY + 10 * S, 4 * S, 4 * S);

    // weapon at its real in-game length, barrel pointing right like in game
    const tex = ff.textures.get(`weapon_${w.id}`);
    const img = tex.getSourceImage();
    const scale = (w.drawnWidth / img.width) * S;
    const wx = cubeX + CUBE + 20;
    const wy = cubeY + CUBE / 2 - (img.height * scale) / 2;
    ctx.drawImage(img, wx, wy, img.width * scale, img.height * scale);

    // text block underneath the art
    const tx = cx + 26;
    const ty = cy + ch - 60;
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText(w.name, tx, ty);
    ctx.fillStyle = '#54e0cf';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(w.tagline, tx + ctx.measureText(w.name).width + 118, ty);

    ctx.fillStyle = '#a9c4c1';
    ctx.font = '15px sans-serif';
    ctx.fillText(`${w.damage} damage   -   ${w.cost} energy   -   ${w.drawnWidth} px, ${(w.drawnWidth / 48).toFixed(2)}x the cube`, tx, ty + 24);
  });

  // --- what the rounds look like -------------------------------------------------
  const rounds = [
    { tex: 'proj_rocket', label: 'Rocket', scale: 2 },
    { tex: 'proj_plasma', label: 'Plasma', scale: 2 },
    { tex: 'proj_crystal', label: 'Crystal', scale: 2 },
    { tex: 'proj_boulder', label: 'Boulder', scale: 2 },
    { tex: 'proj_cage', label: 'Cage', scale: 2 },
    { tex: 'proj_sniper', label: 'Rail slug', scale: 2 },
    { tex: 'proj_handgun', label: 'Slug', scale: 2 },
    { tex: 'proj_smg', label: 'SMG round', scale: 2 },
  ];
  const stripY = H - 104;
  ctx.fillStyle = '#54e0cf';
  ctx.font = 'bold 17px sans-serif';
  ctx.fillText('ROUNDS IN FLIGHT', PAD, stripY);
  let sx = PAD;
  for (const r of rounds) {
    const tex = ff.textures.get(r.tex);
    if (!tex || tex.key === '__MISSING') continue;
    const img = tex.getSourceImage();
    const sc = Math.min(1, 44 / img.height); // every round drawn at the same 44 px height
    ctx.drawImage(img, sx, stripY + 14, img.width * sc, img.height * sc);
    ctx.fillStyle = '#8fb3b0';
    ctx.font = '12px sans-serif';
    ctx.fillText(r.label, sx, stripY + 74);
    sx += Math.max(120, img.width * sc + 42);
  }

  ctx.fillStyle = '#5c7b7d';
  ctx.font = '14px sans-serif';
  ctx.fillText('Held weapons pivot on their grip just outside the cube, so the barrel reaches forward instead of the sprite covering the fighter.', PAD, H - 12);

  return cv.toDataURL('image/png');
}, weapons);

const outPath = path.join('docs', 'img', 'weapons-sheet.png');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, Buffer.from(dataUrl.split(',')[1], 'base64'));
console.log(`saved ${outPath}`);
await browser.close();
