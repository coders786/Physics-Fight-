import Phaser from 'phaser';
import { BLOCK_SIZE, COLORS, PLAYER_SIZE } from './constants';

function makeCanvas(
  scene: Phaser.Scene,
  key: string,
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
): void {
  if (scene.textures.exists(key)) return;
  const ss = 2; // 2x supersampling for crisp anti-aliased edges
  const tex = scene.textures.createCanvas(key, w * ss, h * ss);
  if (!tex) return;
  const ctx = tex.getContext();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(ss, ss);
  draw(ctx, w, h);
  tex.refresh();
}

function hexCss(num: number): string {
  return `#${num.toString(16).padStart(6, '0')}`;
}

function drawOutlinedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  border = 3
): void {
  ctx.fillStyle = '#000000';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = fill;
  ctx.fillRect(x + border, y + border, w - border * 2, h - border * 2);
}

function drawPlayerBody(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  primaryHex: string,
  lightHex: string
): void {
  const b = 3;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = primaryHex;
  ctx.fillRect(b, b, w - b * 2, h - b * 2);

  // Subtle diagonal lighter-tone sheen across upper-left half
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(b, b);
  ctx.lineTo(w - b, b);
  ctx.lineTo(b, h - b);
  ctx.closePath();
  ctx.clip();
  ctx.fillStyle = lightHex;
  ctx.globalAlpha = 0.45;
  ctx.fillRect(b, b, w - b * 2, h - b * 2);
  ctx.restore();
}

function drawPlayerIcon(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  primaryHex: string,
  lightHex: string
): void {
  drawPlayerBody(ctx, w, h, primaryHex, lightHex);
  const eyeW = Math.max(4, Math.round(w * 0.14));
  const eyeH = Math.max(4, Math.round(h * 0.14));
  const eyeY = Math.round(h * 0.28);
  ctx.fillStyle = '#000000';
  ctx.fillRect(Math.round(w * 0.25), eyeY, eyeW, eyeH);
  ctx.fillRect(Math.round(w * 0.61), eyeY, eyeW, eyeH);
}

export function ensureGameTextures(scene: Phaser.Scene): void {
  // Player square bodies (eyes drawn dynamically for blinking/squinting/KO)
  makeCanvas(scene, 'player1_body', PLAYER_SIZE, PLAYER_SIZE, (ctx, w, h) => {
    drawPlayerBody(ctx, w, h, hexCss(COLORS.P1_PRIMARY), hexCss(COLORS.P1_LIGHT));
  });
  makeCanvas(scene, 'player2_body', PLAYER_SIZE, PLAYER_SIZE, (ctx, w, h) => {
    drawPlayerBody(ctx, w, h, hexCss(COLORS.P2_PRIMARY), hexCss(COLORS.P2_LIGHT));
  });

  // Player icons with static eyes (Title & Controls panels)
  makeCanvas(scene, 'icon_p1', 42, 42, (ctx, w, h) => {
    drawPlayerIcon(ctx, w, h, hexCss(COLORS.P1_PRIMARY), hexCss(COLORS.P1_LIGHT));
  });
  makeCanvas(scene, 'icon_p2', 42, 42, (ctx, w, h) => {
    drawPlayerIcon(ctx, w, h, hexCss(COLORS.P2_PRIMARY), hexCss(COLORS.P2_LIGHT));
  });

  // Wooden Crate (58x58, warm tan beveled square with 4 vertical center plank lines)
  makeCanvas(scene, 'block_wood', BLOCK_SIZE, BLOCK_SIZE, (ctx, w, h) => {
    drawOutlinedRect(ctx, 0, 0, w, h, hexCss(COLORS.WOOD_BASE), 3);
    // Bevel highlights
    ctx.fillStyle = hexCss(COLORS.WOOD_LIGHT);
    ctx.fillRect(3, 3, w - 6, 4);
    ctx.fillRect(3, 3, 4, h - 6);
    ctx.fillStyle = hexCss(COLORS.WOOD_DARK);
    ctx.fillRect(3, h - 7, w - 6, 4);
    ctx.fillRect(w - 7, 3, 4, h - 6);
    // Inner frame & 4 vertical center plank lines
    ctx.fillRect(8, 8, w - 16, 3);
    ctx.fillRect(8, h - 11, w - 16, 3);
    const plankXs = [15, 23, 32, 40];
    for (const px of plankXs) {
      ctx.fillRect(px, 11, 3, h - 22);
    }
  });

  // Ice Block (58x58, translucent frosted sky-blue)
  makeCanvas(scene, 'block_ice', BLOCK_SIZE, BLOCK_SIZE, (ctx, w, h) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = hexCss(COLORS.ICE_BASE);
    ctx.globalAlpha = 0.88;
    ctx.fillRect(3, 3, w - 6, h - 6);
    ctx.globalAlpha = 1;
    // Frosted top highlight & diagonal sheen
    ctx.fillStyle = hexCss(COLORS.ICE_LIGHT);
    ctx.fillRect(3, 3, w - 6, 5);
    ctx.fillRect(3, 3, 5, h - 6);
    ctx.beginPath();
    ctx.moveTo(10, 44);
    ctx.lineTo(36, 10);
    ctx.lineTo(44, 10);
    ctx.lineTo(18, 44);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = hexCss(COLORS.ICE_DARK);
    ctx.fillRect(3, h - 7, w - 6, 4);
    ctx.fillRect(w - 7, 3, 4, h - 6);
  });

  // Snow Block (58x58, pale white subsurface snow grid)
  makeCanvas(scene, 'block_snow', BLOCK_SIZE, BLOCK_SIZE, (ctx, w, h) => {
    drawOutlinedRect(ctx, 0, 0, w, h, hexCss(COLORS.SNOW_BASE), 3);
    ctx.fillStyle = hexCss(COLORS.SNOW_LIGHT);
    ctx.fillRect(3, 3, w - 6, 5);
    ctx.fillStyle = hexCss(COLORS.SNOW_DARK);
    ctx.fillRect(3, h - 8, w - 6, 5);
    ctx.fillRect(14, 18, 6, 4);
    ctx.fillRect(34, 28, 8, 4);
    ctx.fillRect(20, 40, 7, 4);
  });

  // Stone Block (58x58, cool grey beveled square)
  makeCanvas(scene, 'block_stone', BLOCK_SIZE, BLOCK_SIZE, (ctx, w, h) => {
    drawOutlinedRect(ctx, 0, 0, w, h, hexCss(COLORS.STONE_BASE), 3);
    ctx.fillStyle = hexCss(COLORS.STONE_LIGHT);
    ctx.fillRect(3, 3, w - 6, 5);
    ctx.fillRect(3, 3, 5, h - 6);
    ctx.fillStyle = hexCss(COLORS.STONE_DARK);
    ctx.fillRect(3, h - 8, w - 6, 5);
    ctx.fillRect(w - 8, 3, 5, h - 6);
    ctx.fillRect(12, 14, 10, 4);
    ctx.fillRect(34, 38, 12, 4);
  });

  // Damaged Stone Block (58x58, charcoal dark-grey with crack lines)
  makeCanvas(scene, 'block_stone_damaged', BLOCK_SIZE, BLOCK_SIZE, (ctx, w, h) => {
    drawOutlinedRect(ctx, 0, 0, w, h, hexCss(COLORS.STONE_DAMAGED_BASE), 3);
    ctx.fillStyle = hexCss(COLORS.STONE_DAMAGED_LIGHT);
    ctx.fillRect(3, 3, w - 6, 4);
    ctx.fillStyle = hexCss(COLORS.STONE_DAMAGED_DARK);
    ctx.fillRect(3, h - 7, w - 6, 4);
    // Cracks
    ctx.fillStyle = '#000000';
    ctx.fillRect(14, 6, 3, 14);
    ctx.fillRect(17, 17, 10, 3);
    ctx.fillRect(24, 20, 3, 14);
    ctx.fillRect(27, 31, 12, 3);
    ctx.fillRect(36, 34, 3, 16);
  });

  // --- WEAPON ICONS (12) ---
  // 1. Cage Launcher icon
  makeCanvas(scene, 'weapon_cage', 28, 28, (ctx, w, h) => {
    drawOutlinedRect(ctx, 0, 0, w, h, '#8c5a2b', 2);
    ctx.fillStyle = '#3b2410';
    ctx.fillRect(4, 4, w - 8, h - 8);
    ctx.fillStyle = '#b97b42';
    ctx.fillRect(7, 3, 3, h - 6);
    ctx.fillRect(13, 3, 3, h - 6);
    ctx.fillRect(19, 3, 3, h - 6);
  });

  // 2. Boulder Cannon icon
  makeCanvas(scene, 'weapon_boulder', 28, 28, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(14, 14, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8b9499';
    ctx.beginPath();
    ctx.arc(14, 14, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#b6bfc4';
    ctx.beginPath();
    ctx.arc(11, 11, 4, 0, Math.PI * 2);
    ctx.fill();
  });

  // 3. Bouncy Plasma icon
  makeCanvas(scene, 'weapon_plasma', 26, 26, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(13, 13, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#47e847';
    ctx.beginPath();
    ctx.arc(13, 13, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c4ffc4';
    ctx.beginPath();
    ctx.arc(10, 10, 3, 0, Math.PI * 2);
    ctx.fill();
  });

  // 4. Jet Arrow icon
  makeCanvas(scene, 'weapon_jet', 32, 22, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 6, 18, 10);
    ctx.beginPath();
    ctx.moveTo(14, 0);
    ctx.lineTo(32, 11);
    ctx.lineTo(14, 22);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#2cf2ff';
    ctx.fillRect(2, 8, 15, 6);
    ctx.beginPath();
    ctx.moveTo(16, 4);
    ctx.lineTo(28, 11);
    ctx.lineTo(16, 18);
    ctx.closePath();
    ctx.fill();
  });

  // 5. Sniper Rifle
  makeCanvas(scene, 'weapon_sniper', 50, 18, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 7, 10, 8); // stock
    ctx.fillRect(8, 6, 20, 6); // body
    ctx.fillRect(28, 7, 22, 4); // long barrel
    ctx.fillRect(14, 1, 12, 5); // scope
    ctx.fillStyle = '#383e42';
    ctx.fillRect(10, 7, 16, 3);
    ctx.fillRect(16, 2, 8, 3);
  });

  // 6. Submachine Gun (SMG)
  makeCanvas(scene, 'weapon_smg', 34, 20, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(2, 4, 22, 7);
    ctx.fillRect(24, 5, 10, 4);
    ctx.fillRect(6, 11, 5, 8);
    ctx.fillRect(16, 11, 4, 9);
    ctx.fillStyle = '#3b4045';
    ctx.fillRect(4, 5, 18, 4);
  });

  // 7. Flamethrower (green-accented black rifle)
  makeCanvas(scene, 'weapon_flamethrower', 42, 20, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(2, 6, 26, 9);
    ctx.fillRect(28, 8, 12, 5);
    ctx.fillRect(36, 6, 5, 9);
    ctx.fillStyle = '#36c94f';
    ctx.fillRect(6, 8, 16, 5);
    ctx.fillStyle = '#ff8822';
    ctx.fillRect(38, 8, 3, 5);
  });

  // 8. Grand Piano Launcher icon
  makeCanvas(scene, 'weapon_piano', 34, 26, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.moveTo(2, 22);
    ctx.lineTo(2, 4);
    ctx.quadraticCurveTo(16, 0, 22, 10);
    ctx.lineTo(32, 12);
    ctx.lineTo(32, 22);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#222629';
    ctx.fillRect(5, 6, 14, 10);
    // White keys
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(4, 17, 26, 4);
    ctx.fillStyle = '#000000';
    for (let kx = 7; kx < 28; kx += 4) {
      ctx.fillRect(kx, 17, 2, 2);
    }
  });

  // 9. Handgun
  makeCanvas(scene, 'weapon_handgun', 26, 18, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(2, 2, 22, 8);
    ctx.fillRect(3, 9, 8, 9);
    ctx.fillStyle = '#8b9499';
    ctx.fillRect(4, 4, 18, 4);
    ctx.fillStyle = '#3c4043';
    ctx.fillRect(5, 10, 4, 6);
  });

  // 10. Laser Cannon
  makeCanvas(scene, 'weapon_laser', 38, 18, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(2, 3, 28, 12);
    ctx.fillRect(30, 5, 8, 8);
    ctx.fillStyle = '#4e5f6b';
    ctx.fillRect(4, 5, 24, 8);
    ctx.fillStyle = '#2ff5ff';
    ctx.fillRect(8, 7, 18, 4);
    ctx.fillRect(32, 6, 4, 6);
  });

  // 11. Rocket Launcher
  makeCanvas(scene, 'weapon_rocket', 40, 18, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(2, 4, 26, 10);
    ctx.fillRect(26, 3, 8, 12);
    ctx.fillStyle = '#3a8c47';
    ctx.fillRect(4, 6, 22, 6);
    // Red-tipped white missile peeking out
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(28, 6, 6, 6);
    ctx.fillStyle = '#ee3b3b';
    ctx.fillRect(34, 6, 5, 6);
  });

  // 12. Crystal Staff
  makeCanvas(scene, 'weapon_staff', 44, 18, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 6, 32, 6);
    ctx.fillStyle = '#8a5229';
    ctx.fillRect(2, 7, 28, 4);
    // Glowing cyan gem
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.moveTo(30, 9);
    ctx.lineTo(37, 1);
    ctx.lineTo(44, 9);
    ctx.lineTo(37, 17);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#2ef6ff';
    ctx.beginPath();
    ctx.moveTo(32, 9);
    ctx.lineTo(37, 3);
    ctx.lineTo(42, 9);
    ctx.lineTo(37, 15);
    ctx.closePath();
    ctx.fill();
  });

  // --- PROJECTILES & PROPS ---
  makeCanvas(scene, 'proj_cage', 48, 48, (ctx, w, h) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, 6);
    ctx.fillRect(0, h - 6, w, 6);
    ctx.fillRect(0, 0, 6, h);
    ctx.fillRect(w - 6, 0, 6, h);
    for (const bx of [13, 22, 31]) {
      ctx.fillRect(bx, 0, 5, h);
    }
    ctx.fillStyle = '#b47439';
    ctx.fillRect(1, 1, w - 2, 4);
    ctx.fillRect(1, h - 5, w - 2, 4);
    ctx.fillRect(1, 1, 4, h - 2);
    ctx.fillRect(w - 5, 1, 4, h - 2);
    for (const bx of [14, 23, 32]) {
      ctx.fillRect(bx, 1, 3, h - 2);
    }
  });

  makeCanvas(scene, 'proj_boulder', 38, 38, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(19, 19, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8d969c';
    ctx.beginPath();
    ctx.arc(19, 19, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#b9c1c6';
    ctx.beginPath();
    ctx.arc(14, 14, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#656e73';
    ctx.fillRect(21, 22, 6, 4);
  });

  makeCanvas(scene, 'proj_plasma', 26, 26, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(13, 13, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#40ef40';
    ctx.beginPath();
    ctx.arc(13, 13, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d4ffd4';
    ctx.beginPath();
    ctx.arc(10, 10, 3, 0, Math.PI * 2);
    ctx.fill();
  });

  // Crystal Staff round: a shard, visually distinct from the plasma orb.
  makeCanvas(scene, 'proj_crystal', 24, 24, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.moveTo(12, 1);
    ctx.lineTo(23, 12);
    ctx.lineTo(12, 23);
    ctx.lineTo(1, 12);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#39e0d6';
    ctx.beginPath();
    ctx.moveTo(12, 4);
    ctx.lineTo(20, 12);
    ctx.lineTo(12, 20);
    ctx.lineTo(4, 12);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#e8fffd';
    ctx.beginPath();
    ctx.moveTo(12, 6);
    ctx.lineTo(15, 11);
    ctx.lineTo(12, 13);
    ctx.lineTo(9, 11);
    ctx.closePath();
    ctx.fill();
  });

  makeCanvas(scene, 'proj_handgun', 16, 12, (ctx) => {
    ctx.fillStyle = '#2ff2ff';
    ctx.fillRect(0, 0, 16, 12);
    ctx.fillStyle = '#000000';
    ctx.fillRect(2, 2, 12, 8);
    ctx.fillStyle = '#32383d';
    ctx.fillRect(4, 4, 8, 4);
  });

  makeCanvas(scene, 'proj_sniper', 26, 8, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 26, 8);
    ctx.fillStyle = '#ffe94d';
    ctx.fillRect(2, 2, 22, 4);
  });

  makeCanvas(scene, 'proj_smg', 12, 7, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 12, 7);
    ctx.fillStyle = '#ffe442';
    ctx.fillRect(2, 2, 8, 3);
  });

  makeCanvas(scene, 'proj_rocket', 30, 14, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 2, 24, 10);
    ctx.beginPath();
    ctx.moveTo(22, 0);
    ctx.lineTo(30, 7);
    ctx.lineTo(22, 14);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(2, 4, 18, 6);
    ctx.fillStyle = '#ef3232';
    ctx.fillRect(18, 4, 8, 6);
  });

  // Oversized Grand Piano rigid body (~1.6x block size)
  makeCanvas(scene, 'prop_piano', 92, 72, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.moveTo(4, 58);
    ctx.lineTo(4, 14);
    ctx.quadraticCurveTo(36, 0, 56, 22);
    ctx.lineTo(88, 28);
    ctx.lineTo(88, 58);
    ctx.closePath();
    ctx.fill();
    // Legs
    ctx.fillRect(8, 58, 10, 14);
    ctx.fillRect(74, 58, 10, 14);
    // Lid highlight
    ctx.fillStyle = '#25292e';
    ctx.fillRect(10, 14, 38, 24);
    // Keyboard
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(10, 42, 72, 11);
    ctx.fillStyle = '#000000';
    for (let kx = 16; kx < 78; kx += 8) {
      ctx.fillRect(kx, 42, 4, 6);
    }
  });

  // Title V-funnel extra props: frying pan, green RPG, yellow pixel fist
  makeCanvas(scene, 'prop_pan', 48, 20, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 7, 20, 6);
    ctx.fillRect(18, 3, 30, 14);
    ctx.fillStyle = '#33373b';
    ctx.fillRect(21, 5, 24, 10);
  });

  makeCanvas(scene, 'prop_rpg', 58, 22, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 6, 40, 10);
    ctx.fillRect(38, 3, 18, 16);
    ctx.fillStyle = '#3f994a';
    ctx.fillRect(3, 8, 35, 6);
    ctx.fillStyle = '#c43b3b';
    ctx.fillRect(40, 6, 14, 10);
  });

  makeCanvas(scene, 'prop_fist', 64, 56, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(8, 4, 48, 36);
    ctx.fillRect(0, 16, 16, 22);
    ctx.fillRect(16, 38, 32, 18);
    ctx.fillStyle = '#ffd426';
    ctx.fillRect(12, 8, 40, 28);
    ctx.fillRect(4, 20, 10, 14);
    ctx.fillRect(20, 38, 24, 14);
    // Knuckle lines
    ctx.fillStyle = '#000000';
    ctx.fillRect(22, 8, 3, 14);
    ctx.fillRect(32, 8, 3, 14);
    ctx.fillRect(42, 8, 3, 14);
  });

  // --- SKY PICKUPS ---
  makeCanvas(scene, 'pickup_shield', 44, 34, (ctx) => {
    // Soft cyan glow
    ctx.fillStyle = 'rgba(61, 245, 255, 0.35)';
    ctx.beginPath();
    ctx.roundRect(0, 0, 44, 34, 17);
    ctx.fill();
    // White black-bordered capsule
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.roundRect(4, 4, 36, 26, 13);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(7, 7, 30, 20, 10);
    ctx.fill();
    ctx.fillStyle = '#00b7cf';
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('S', 22, 18);
  });

  makeCanvas(scene, 'pickup_energy', 44, 34, (ctx) => {
    // Soft yellow glow
    ctx.fillStyle = 'rgba(255, 230, 51, 0.4)';
    ctx.beginPath();
    ctx.roundRect(0, 0, 44, 34, 17);
    ctx.fill();
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.roundRect(4, 4, 36, 26, 13);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(7, 7, 30, 20, 10);
    ctx.fill();
    ctx.fillStyle = '#e09f00';
    ctx.font = 'bold 16px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('E', 22, 18);
  });

  makeCanvas(scene, 'pickup_medkit', 36, 36, (ctx) => {
    drawOutlinedRect(ctx, 0, 0, 36, 36, '#ffffff', 3);
    ctx.fillStyle = '#2ad943';
    ctx.fillRect(14, 7, 8, 22);
    ctx.fillRect(7, 14, 22, 8);
  });

  // Persistent curved bright-red pixel-art back-arrow
  makeCanvas(scene, 'back_arrow', 46, 38, (ctx) => {
    ctx.fillStyle = '#000000';
    // Arrowhead outline
    ctx.beginPath();
    ctx.moveTo(0, 15);
    ctx.lineTo(18, 0);
    ctx.lineTo(18, 10);
    ctx.quadraticCurveTo(42, 10, 44, 36);
    ctx.lineTo(31, 36);
    ctx.quadraticCurveTo(31, 21, 18, 21);
    ctx.lineTo(18, 30);
    ctx.closePath();
    ctx.fill();

    // Bright red inner fill
    ctx.fillStyle = '#ff3636';
    ctx.beginPath();
    ctx.moveTo(5, 15);
    ctx.lineTo(15, 6);
    ctx.lineTo(15, 13);
    ctx.quadraticCurveTo(38, 13, 40, 33);
    ctx.lineTo(34, 33);
    ctx.quadraticCurveTo(34, 18, 15, 18);
    ctx.lineTo(15, 24);
    ctx.closePath();
    ctx.fill();
  });

  // Crisp 4x4 white pixel snowflake
  makeCanvas(scene, 'snowflake', 4, 4, (ctx) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 4, 4);
  });

  // Crisp 6x6 white/yellow particle square
  makeCanvas(scene, 'pixel_dot', 6, 6, (ctx) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 6, 6);
  });

  // Crisp 24x24 white circle for pooled muzzle flashes
  makeCanvas(scene, 'circle_dot', 24, 24, (ctx) => {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(12, 12, 11, 0, Math.PI * 2);
    ctx.fill();
  });

  // Cached eye expression textures (eliminates 60Hz Graphics.clear() per fighter)
  makeCanvas(scene, 'eyes_normal', 32, 12, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(3, 3, 6, 6);
    ctx.fillRect(23, 3, 6, 6);
  });

  makeCanvas(scene, 'eyes_squint', 32, 12, (ctx) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(2, 5, 8, 3);
    ctx.fillRect(22, 5, 8, 3);
  });

  makeCanvas(scene, 'eyes_ko', 32, 12, (ctx) => {
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(2, 2);
    ctx.lineTo(10, 10);
    ctx.moveTo(10, 2);
    ctx.lineTo(2, 10);
    ctx.moveTo(22, 2);
    ctx.lineTo(30, 10);
    ctx.moveTo(30, 2);
    ctx.lineTo(22, 10);
    ctx.stroke();
  });

  // Cached status aura frames (Shield cyan & Energy yellow)
  makeCanvas(scene, 'aura_shield', PLAYER_SIZE + 16, PLAYER_SIZE + 16, (ctx, w, h) => {
    ctx.strokeStyle = 'rgba(61, 245, 255, 0.72)';
    ctx.lineWidth = 7;
    ctx.strokeRect(4, 4, w - 8, h - 8);
  });

  makeCanvas(scene, 'aura_energy', PLAYER_SIZE + 16, PLAYER_SIZE + 16, (ctx, w, h) => {
    ctx.strokeStyle = 'rgba(255, 230, 51, 0.75)';
    ctx.lineWidth = 7;
    ctx.strokeRect(4, 4, w - 8, h - 8);
  });
}
