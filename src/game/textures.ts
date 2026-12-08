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

/** Lighten (t > 0) or darken (t < 0) a hex colour by a fraction. */
function shade(hex: string, t: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = (n >> 16) & 0xff;
  const g = (n >> 8) & 0xff;
  const b = n & 0xff;
  const mix = (c: number) => Math.round(t >= 0 ? c + (255 - c) * t : c * (1 + t));
  return `#${((mix(r) << 16) | (mix(g) << 8) | mix(b)).toString(16).padStart(6, '0')}`;
}

/** Sunset rim light: the top edge of everything catches the setting sun. */
function sunsetRim(ctx: CanvasRenderingContext2D, w: number): void {
  ctx.fillStyle = '#ffae5c';
  ctx.globalAlpha = 0.3;
  ctx.fillRect(3, 3, w - 6, 2);
  ctx.globalAlpha = 0.14;
  ctx.fillRect(3, 5, w - 6, 2);
  ctx.globalAlpha = 1;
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

/**
 * Pixel-art sprite renderer.
 *
 * `rows` is a character grid, one character per art pixel; `palette` maps each
 * character to a colour. Every sprite gets a 1-pixel black outline generated
 * automatically so weapons keep the chunky, hand-placed read of the rest of the
 * game instead of smooth vector shapes.
 */
function drawPixelSprite(
  ctx: CanvasRenderingContext2D,
  rows: string[],
  palette: Record<string, string>,
  cell: number,
  offsetX = 0,
  offsetY = 0
): void {
  const height = rows.length;
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const at = (x: number, y: number): string => {
    if (y < 0 || y >= height || x < 0 || x >= rows[y].length) return '.';
    return rows[y][x];
  };

  // Pass 1: outline every filled pixel's empty 8-neighbourhood with black.
  ctx.fillStyle = '#05070a';
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (at(x, y) === '.') continue;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (at(x + dx, y + dy) !== '.') continue;
          ctx.fillRect(offsetX + (x + dx) * cell, offsetY + (y + dy) * cell, cell, cell);
        }
      }
    }
  }

  // Pass 2: the art itself, one flat colour per pixel (no gradients).
  //
  // `#` means "the dark outline colour" and needs no palette entry. It used to
  // fall through to transparent, which punched see-through holes through every
  // gun's frame, trigger and shading - the art looked like a loose sketch of a
  // weapon with the sky poking through it.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ch = at(x, y);
      if (ch === '.') continue;
      const color = palette[ch] ?? (ch === '#' ? '#05070a' : undefined);
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(offsetX + x * cell, offsetY + y * cell, cell, cell);
    }
  }
}

function drawPlayerBody(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  primaryHex: string,
  lightHex: string
): void {
  const b = 3;
  ctx.fillStyle = '#07060e';
  ctx.fillRect(0, 0, w, h);

  // Body with a top-lit vertical gradient, like a chunky arcade sprite.
  const body = ctx.createLinearGradient(0, b, 0, h - b);
  body.addColorStop(0, lightHex);
  body.addColorStop(0.42, primaryHex);
  body.addColorStop(1, shade(primaryHex, -0.34));
  ctx.fillStyle = body;
  ctx.fillRect(b, b, w - b * 2, h - b * 2);

  // Rim light along the top and left, deep shadow along the bottom right.
  ctx.fillStyle = lightHex;
  ctx.fillRect(b, b, w - b * 2, 2);
  ctx.fillRect(b, b, 2, h - b * 2);
  ctx.fillStyle = shade(primaryHex, -0.5);
  ctx.fillRect(b, h - b - 3, w - b * 2, 3);
  ctx.fillRect(w - b - 3, b, 3, h - b * 2);

  // Diagonal specular sheen across the upper-left half.
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(b, b);
  ctx.lineTo(w - b, b);
  ctx.lineTo(b, h - b);
  ctx.closePath();
  ctx.clip();
  ctx.fillStyle = lightHex;
  ctx.globalAlpha = 0.22;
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

/**
 * Rendered size (in game pixels) of each held weapon texture.
 *
 * Filled in by `ensureGameTextures()` after the pixel grids are trimmed, so the
 * scene can work out where the barrel actually ends.
 */
export const WEAPON_ART: Record<string, { w: number; h: number }> = {};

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

  // Wooden Crate (58x58): top-lit gradient planks, dark seams, corner bolts.
  makeCanvas(scene, 'block_wood', BLOCK_SIZE, BLOCK_SIZE, (ctx, w, h) => {
    const base = hexCss(COLORS.WOOD_BASE);
    ctx.fillStyle = '#08060a';
    ctx.fillRect(0, 0, w, h);

    const fill = ctx.createLinearGradient(0, 3, w * 0.6, h);
    fill.addColorStop(0, hexCss(COLORS.WOOD_LIGHT));
    fill.addColorStop(0.55, base);
    fill.addColorStop(1, hexCss(COLORS.WOOD_DARK));
    ctx.fillStyle = fill;
    ctx.fillRect(3, 3, w - 6, h - 6);

    // Plank seams with a 1px highlight on their leading edge.
    const planks = [14, 24, 34, 44];
    for (const px of planks) {
      ctx.fillStyle = shade(hexCss(COLORS.WOOD_DARK), -0.35);
      ctx.fillRect(px, 6, 3, h - 12);
      ctx.fillStyle = hexCss(COLORS.WOOD_LIGHT);
      ctx.fillRect(px + 3, 6, 1, h - 12);
    }

    // Frame: inset border with light top/left and shadow bottom/right.
    ctx.fillStyle = hexCss(COLORS.WOOD_LIGHT);
    ctx.fillRect(3, 3, w - 6, 4);
    ctx.fillRect(3, 3, 4, h - 6);
    ctx.fillStyle = shade(hexCss(COLORS.WOOD_DARK), -0.25);
    ctx.fillRect(3, h - 8, w - 6, 5);
    ctx.fillRect(w - 8, 3, 5, h - 6);
    ctx.fillStyle = shade(hexCss(COLORS.WOOD_DARK), -0.4);
    ctx.fillRect(6, 7, w - 12, 2);
    ctx.fillRect(6, h - 9, w - 12, 2);

    // Corner bolts catch the light.
    ctx.fillStyle = '#120d0a';
    for (const [bx, by] of [
      [8, 8],
      [w - 12, 8],
      [8, h - 12],
      [w - 12, h - 12],
    ]) {
      ctx.fillRect(bx, by, 4, 4);
      ctx.fillStyle = hexCss(COLORS.WOOD_LIGHT);
      ctx.fillRect(bx, by, 2, 2);
      ctx.fillStyle = '#120d0a';
    }
    sunsetRim(ctx, w);
  });

  // Ice Block (58x58, frosted glass with a bright top edge)
  makeCanvas(scene, 'block_ice', BLOCK_SIZE, BLOCK_SIZE, (ctx, w, h) => {
    ctx.fillStyle = '#06080c';
    ctx.fillRect(0, 0, w, h);
    const ice = ctx.createLinearGradient(0, 3, w * 0.4, h);
    ice.addColorStop(0, hexCss(COLORS.ICE_LIGHT));
    ice.addColorStop(0.5, hexCss(COLORS.ICE_BASE));
    ice.addColorStop(1, hexCss(COLORS.ICE_DARK));
    ctx.fillStyle = ice;
    ctx.globalAlpha = 0.92;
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

  // Snow Block (58x58): bright packed snow with blue shadow pockets.
  makeCanvas(scene, 'block_snow', BLOCK_SIZE, BLOCK_SIZE, (ctx, w, h) => {
    ctx.fillStyle = '#0a0d14';
    ctx.fillRect(0, 0, w, h);
    const snow = ctx.createLinearGradient(0, 3, w * 0.35, h);
    snow.addColorStop(0, '#ffffff');
    snow.addColorStop(0.55, hexCss(COLORS.SNOW_BASE));
    snow.addColorStop(1, hexCss(COLORS.SNOW_DARK));
    ctx.fillStyle = snow;
    ctx.fillRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(3, 3, w - 6, 4);
    ctx.fillStyle = shade(hexCss(COLORS.SNOW_DARK), -0.18);
    ctx.fillRect(3, h - 8, w - 6, 5);
    ctx.fillRect(w - 8, 3, 5, h - 6);
    // Shadow pockets + sparkles.
    ctx.fillStyle = shade(hexCss(COLORS.SNOW_DARK), -0.05);
    ctx.fillRect(13, 19, 8, 5);
    ctx.fillRect(32, 30, 10, 5);
    ctx.fillRect(19, 41, 9, 5);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(15, 21, 3, 2);
    ctx.fillRect(34, 32, 4, 2);
    ctx.fillRect(21, 43, 3, 2);
    sunsetRim(ctx, w);
  });

  // Stone Block (58x58): cool grey, top-lit, chipped.
  makeCanvas(scene, 'block_stone', BLOCK_SIZE, BLOCK_SIZE, (ctx, w, h) => {
    const base = hexCss(COLORS.STONE_BASE);
    ctx.fillStyle = '#06070a';
    ctx.fillRect(0, 0, w, h);
    const fill = ctx.createLinearGradient(0, 3, w * 0.5, h);
    fill.addColorStop(0, hexCss(COLORS.STONE_LIGHT));
    fill.addColorStop(0.6, base);
    fill.addColorStop(1, hexCss(COLORS.STONE_DARK));
    ctx.fillStyle = fill;
    ctx.fillRect(3, 3, w - 6, h - 6);

    ctx.fillStyle = hexCss(COLORS.STONE_LIGHT);
    ctx.fillRect(3, 3, w - 6, 3);
    ctx.fillRect(3, 3, 3, h - 6);
    ctx.fillStyle = shade(hexCss(COLORS.STONE_DARK), -0.4);
    ctx.fillRect(3, h - 7, w - 6, 4);
    ctx.fillRect(w - 7, 3, 4, h - 6);

    // Chips and speckles.
    ctx.fillStyle = shade(hexCss(COLORS.STONE_DARK), -0.2);
    ctx.fillRect(11, 13, 11, 3);
    ctx.fillRect(33, 21, 9, 3);
    ctx.fillRect(19, 33, 13, 3);
    ctx.fillRect(37, 41, 10, 3);
    ctx.fillStyle = hexCss(COLORS.STONE_LIGHT);
    ctx.fillRect(13, 16, 6, 2);
    ctx.fillRect(35, 24, 5, 2);
    ctx.fillRect(21, 36, 8, 2);
    sunsetRim(ctx, w);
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

  // --- WEAPON SPRITES (12) - hand-placed pixel art -------------------------
  // Each sprite is a character grid at 2 design px per art pixel, so the
  // silhouette stays chunky and readable when the fighter holds it.
  const WEAPONS: Array<{
    id: string;
    palette: Record<string, string>;
    rows: string[];
  }> = [
    {
      // 1. Duelist Sidearm - stubby revolver with a fat cylinder
      id: 'handgun',
      palette: { d: '#39434f', m: '#9dabbd', l: '#e6eef7', a: '#2ff2ff', b: '#ffffff' },
      rows: [
        '.............',
        '...#######...',
        '..#lllllm##..',
        '..#mmmmmmmmma',
        '..##m####....',
        '...#dm#......',
        '...#dm#......',
        '...#dd#......',
        '....##.......',
      ],
    },
    {
      // 2. Rattle SMG - boxy receiver, stubby barrel, long magazine
      id: 'smg',
      palette: { d: '#463f30', m: '#ab9c80', l: '#ecdcbc', a: '#ffd23f', b: '#fff6c2' },
      rows: [
        '.................',
        '....#######......',
        '...#llllmmm##....',
        '..#mmmmmmmmmm####',
        '..#mmammmmmmmmaa#',
        '..#mm#########...',
        '...#dm#..........',
        '...#dm#..........',
        '...#dd#..........',
        '....##...........',
      ],
    },
    {
      // 3. Rail Sniper - scope, thin receiver, very long rail barrel
      id: 'sniper',
      palette: { d: '#2f4553', m: '#8fb2c4', l: '#ddf1fa', a: '#39e0d6', b: '#e8fffd' },
      rows: [
        '.........................',
        '......####...............',
        '.....#bllb#....##########',
        '...#mmmmmmmm##mbblllllml#',
        '..#mmmmmmmmmmmmm#########',
        '...#mmmmm######..........',
        '....#aa##................',
        '....#aa#.................',
        '.....###.................',
      ],
    },
    {
      // 4. Burner - fuel tank, hose, fat nozzle, pilot flame
      id: 'flamethrower',
      palette: { d: '#5a331c', m: '#b06a34', l: '#e0a066', a: '#ff7b1c', b: '#ffe066' },
      rows: [
        '.....................',
        '....######...........',
        '...#mllllm#..........',
        '..#maaaaaam#..#####..',
        '..#maddddam##mmmmmm##',
        '..#mabbbam#mmmmmmmmmb',
        '..#maddddam##mmmmmm##',
        '...#mllllm#..#####...',
        '....######...........',
        '.....................',
      ],
    },
    {
      // 5. Bouncy Plasma - open ring cradle holding a live orb
      id: 'plasma',
      palette: { d: '#1e5a26', m: '#41a04a', l: '#7fd688', a: '#40ef40', b: '#f0fff0' },
      rows: [
        '.............',
        '....#####....',
        '...#mllmm#...',
        '..#mm####mm#.',
        '..#m#bbbb#m#.',
        '.#mm#baab#mm#',
        '.#mm#baab#mm#',
        '.#mm#bbbb#mm#',
        '..#m#bbbb#m#.',
        '..#mm####mm#.',
        '...#mllmm#...',
        '....#####....',
        '.............',
      ],
    },
    {
      // 6. Boulder Cannon - squat barrel with a rock loaded in the mouth
      id: 'boulder',
      palette: { d: '#38414a', m: '#b0bcc6', l: '#eef4f8', a: '#8b9499', b: '#ffffff' },
      rows: [
        '..............',
        '........#lll#.',
        '.......#lllll#',
        '.......#lmlml#',
        '.......#lllll#',
        '........#lll#.',
        '..#########...',
        '.#mmllllmm#...',
        '.#mmmmmmmm#...',
        '.#mmmmmmmm#...',
        '..#########...',
        '...#mm#.......',
        '...#dd#.......',
        '....##........',
      ],
    },
    {
      // 7. Grand Piano - propped lid (the diagonal), body, keyboard, legs. The
      // open lid is what makes it read as a piano and not "a grey box".
      id: 'piano',
      palette: { d: '#1d2530', m: '#5a6a80', l: '#9fb0c6', a: '#f4f4f4', b: '#ffffff' },
      rows: [
        '..................',
        '..#...............',
        '..#l#.............',
        '..#lll#...........',
        '..#lllll#.........',
        '..#lllllll#.......',
        '..#lllllllll#.....',
        '.################.',
        '.#mmmmmmmmmmmaaba#',
        '.#mmmmmmmmmmababa#',
        '.#mmmmmmmmmmmaaba#',
        '.################.',
        '..#mm#.....#mm#...',
        '..#dd#.....#dd#...',
        '...##.......##....',
      ],
    },
    {
      // 8. Cage Launcher - frame rails with a cage round seated on top
      id: 'cage',
      palette: { d: '#5a3a1c', m: '#b07a42', l: '#dcae74', a: '#ffe0b0', b: '#fff6e0' },
      rows: [
        '..............',
        '.....#####....',
        '....#mlllm#...',
        '...#m######m#.',
        '...#m#dada#m#.',
        '...#m#dada#m#.',
        '...#m#dada#m#.',
        '...#m######m#.',
        '...#mmmllmm#..',
        '...#mm####mm#.',
        '...#mm#..#mm#.',
        '...###....###.',
        '..............',
        '..............',
      ],
    },
    {
      // 9. Jet Arrow - swept fin, long body, cyan exhaust
      id: 'jet',
      palette: { d: '#1c5666', m: '#49a3b8', l: '#8fd8e6', a: '#2cf2ff', b: '#ffffff' },
      rows: [
        '................',
        '........#.......',
        '........##......',
        '........###.....',
        '.a#mmmmmmmm#####',
        'aa#mmmmmmmmmmmmm',
        '.a#mmmmmmmm#####',
        '........###.....',
        '........##......',
        '........#.......',
        '................',
      ],
    },
    {
      // 10. Laser Cannon - coil rings, glowing emitter at the muzzle
      id: 'laser',
      palette: { d: '#1b4a60', m: '#5fb2d4', l: '#c9f0ff', a: '#2cf2ff', b: '#ffffff' },
      rows: [
        '...................',
        '...................',
        '...########........',
        '..#l#l#l#l#####aa##',
        '..#mmmmmmmmmmmmmab#',
        '..#l#l#l#l#####aa##',
        '...########........',
        '...................',
        '...................',
      ],
    },
    {
      // 11. Rocket Launcher - fat tube, hazard bands, conical warhead
      id: 'rocket',
      palette: { d: '#3f4420', m: '#aeb463', l: '#e6ec9d', a: '#ff7b1c', b: '#ffe633' },
      rows: [
        '....................',
        '....................',
        '..##############....',
        '.#mmllmmmmmmmmm#####',
        '.#maammaammaammmabb#',
        '.#mmllmmmmmmmmm#####',
        '..##############....',
        '....................',
        '....................',
      ],
    },
    {
      // 12. Crystal Staff - wooden shaft with a floating shard
      id: 'staff',
      palette: { d: '#3f2713', m: '#a06430', l: '#d8a26a', a: '#2ef6ff', b: '#ffffff' },
      rows: [
        '......................',
        '......................',
        '...############..###..',
        '..#mllmmmmmmmm#.#bbb#.',
        '..#mmm#########.#bab#.',
        '..#mllmmmmmmmm#.#bbb#.',
        '...############..###..',
        '......................',
        '......................',
      ],
    },
  ];

  for (const weapon of WEAPONS) {
    const cell = 2;
    // Trim the empty padding off each grid so the texture *is* the art. That
    // keeps the sprite's grip/barrel measurements exact, which is what the
    // fighter's hand placement and muzzle offsets are derived from.
    const cols = weapon.rows.reduce((max, row) => Math.max(max, row.length), 0);
    let minX = cols;
    let minY = weapon.rows.length;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < weapon.rows.length; y++) {
      for (let x = 0; x < weapon.rows[y].length; x++) {
        if (weapon.rows[y][x] === '.') continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (maxX < 0) continue;
    // One cell of bleed all round so the generated outline is never clipped.
    minX = Math.max(0, minX - 1);
    minY = Math.max(0, minY - 1);
    maxX = Math.min(cols - 1, maxX + 1);
    maxY = Math.min(weapon.rows.length - 1, maxY + 1);
    const artW = (maxX - minX + 1) * cell;
    const artH = (maxY - minY + 1) * cell;
    WEAPON_ART[weapon.id] = { w: artW, h: artH };
    makeCanvas(scene, `weapon_${weapon.id}`, artW, artH, (ctx) => {
      drawPixelSprite(ctx, weapon.rows, weapon.palette, cell, -minX * cell, -minY * cell);
    });
  }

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

  // Rounds in flight, drawn on the same hand-placed pixel grid as the guns:
  // a dark tail, a saturated body and a white-hot nose.
  makeCanvas(scene, 'proj_handgun', 16, 12, (ctx) => {
    drawPixelSprite(
      ctx,
      [
        '..tbbbc.',
        '.tbbbbcc',
        'tbbbbcca',
        'tbbbbcca',
        '.tbbbbcc',
        '..tbbbc.',
      ],
      { t: '#1d7f93', b: '#4fdcef', c: '#d9fbff', a: '#ffffff' },
      2
    );
  });

  makeCanvas(scene, 'proj_sniper', 26, 8, (ctx) => {
    drawPixelSprite(
      ctx,
      [
        '..tbbbbbbcc..',
        '.tbbbbbbbccca',
        '.tbbbbbbbccca',
        '..tbbbbbbcc..',
      ],
      { t: '#8a6414', b: '#ffd93a', c: '#fff3a6', a: '#ffffff' },
      2
    );
  });

  makeCanvas(scene, 'proj_smg', 12, 7, (ctx) => {
    drawPixelSprite(
      ctx,
      [
        '....tbbbb...',
        '..ttbbbbcc..',
        '.tbbbbbbccca',
        '.tbbbbbbccca',
        '..ttbbbbcc..',
        '....tbbbb...',
      ],
      { t: '#8a6414', b: '#ffc63a', c: '#ffeaa6', a: '#ffffff' },
      1
    );
  });

  // Rocket round: a rocket. Banded body, red nose cone, swept fins and a lit
  // exhaust plume, all on the same pixel grid as the held weapons.
  const rocketCell = 2;
  const rocketRows = [
    '................',
    '..dd.......a....',
    '..ddd......aa...',
    'bbb.mllalmmaaa..',
    'ccbbmmmammmaaaaa',
    'bbb.dddadddaaa..',
    '..ddd......aa...',
    '..dd.......a....',
    '................',
  ];
  makeCanvas(scene, 'proj_rocket', (16 + 2) * rocketCell, (9 + 2) * rocketCell, (ctx) => {
    drawPixelSprite(
      ctx,
      rocketRows,
      { d: '#2b3138', m: '#c6ced6', l: '#ffffff', a: '#ef3232', b: '#ffb03a', c: '#ffe9a8' },
      rocketCell,
      rocketCell,
      rocketCell
    );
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
