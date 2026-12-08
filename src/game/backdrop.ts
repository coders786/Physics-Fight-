import Phaser from 'phaser';
import { COLORS, GAME_HEIGHT, GAME_WIDTH, GROUND_HEIGHT } from './constants';

/**
 * 32-bit arcade dusk: a burning horizon, a big setting sun, two layers of city
 * silhouette with lit windows, and a grass/dirt cut-away underneath.
 *
 * Every layer is deterministic (hash-based) so the skyline, stars and windows
 * never shimmer between re-layouts.
 */

interface Building {
  x: number;
  w: number;
  h: number;
}

const SKYLINE_BUILDINGS: Building[] = [
  { x: 0, w: 96, h: 255 },
  { x: 96, w: 72, h: 175 },
  { x: 168, w: 118, h: 310 },
  { x: 286, w: 82, h: 205 },
  { x: 368, w: 130, h: 270 },
  { x: 498, w: 94, h: 165 },
  { x: 592, w: 138, h: 320 },
  { x: 730, w: 90, h: 225 },
  { x: 820, w: 145, h: 285 },
  { x: 965, w: 95, h: 190 },
  { x: 1060, w: 122, h: 295 },
  { x: 1182, w: 94, h: 235 },
];

/** Deterministic 0..1 noise for a given integer lattice point. */
function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Visible world-space rectangle for the current camera zoom / canvas size. */
export interface WorldViewRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export function getWorldView(scene: Phaser.Scene): WorldViewRect {
  const cam = scene.cameras.main;
  const zoom = cam?.zoom || 1;
  const width = (scene.scale.width || GAME_WIDTH) / zoom;
  const height = (scene.scale.height || GAME_HEIGHT) / zoom;
  const cx = cam ? cam.midPoint.x : GAME_WIDTH / 2;
  const cy = cam ? cam.midPoint.y : GAME_HEIGHT / 2;
  return {
    left: cx - width / 2,
    top: cy - height / 2,
    right: cx + width / 2,
    bottom: cy + height / 2,
    width,
    height,
  };
}

/**
 * Scales and centres the 1280x720 stage inside the canvas ("contain"), so the
 * whole arena is always visible whatever the window shape. The leftover area is
 * filled by `createViewportBackdrop` instead of showing bars.
 */
export function fitWorldCamera(scene: Phaser.Scene): () => void {
  const apply = () => {
    const cam = scene.cameras.main;
    if (!cam) return;
    const vw = scene.scale.width || GAME_WIDTH;
    const vh = scene.scale.height || GAME_HEIGHT;
    const zoom = Math.min(vw / GAME_WIDTH, vh / GAME_HEIGHT);
    cam.setZoom(zoom);
    // Extra vertical space (tall windows) becomes sky above the arena rather
    // than a black strip of underground below it: bias the stage downwards but
    // never show more than ~90 units of earth under the floor line.
    const spareH = Math.max(0, vh / zoom - GAME_HEIGHT);
    const downwardBias = Math.min(spareH / 2, 90);
    cam.centerOn(GAME_WIDTH / 2, GAME_HEIGHT / 2 + downwardBias);
  };
  apply();
  scene.scale.on('resize', apply);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    scene.scale.off('resize', apply);
  });
  return apply;
}

export interface ViewportBackdropOptions {
  /** Grounded arenas get earth strata under the arena, abyss arenas get a void. */
  mode: 'grounded' | 'abyss';
  /** World y of the ground surface (grounded mode). */
  groundTop?: number;
  /** World y where the abyss darkness starts (abyss mode). */
  voidTop?: number;
  /** Draw the dark fog in front of fighters so they sink into the pit. */
  foregroundVoid?: boolean;
}

export interface ViewportBackdrop {
  relayout: () => void;
  destroy: () => void;
}

/** Where the sun sits, in world space. */
const SUN = { x: GAME_WIDTH * 0.73, y: GAME_HEIGHT - 264, r: 88 };

export function createViewportBackdrop(
  scene: Phaser.Scene,
  opts: ViewportBackdropOptions
): ViewportBackdrop {
  const back = scene.add.graphics().setDepth(-1000);
  // Soft dark corners: cheap, and it sells the depth of an arcade cabinet.
  const vignette = scene.add.graphics().setDepth(390);
  const front =
    opts.mode === 'abyss' && opts.foregroundVoid !== false
      ? scene.add.graphics().setDepth(380)
      : undefined;
  const groundTop = opts.groundTop ?? GAME_HEIGHT - GROUND_HEIGHT;
  const voidTop = opts.voidTop ?? GAME_HEIGHT - 70;

  const relayout = () => {
    const view = getWorldView(scene);
    const { left, right, top, bottom, width } = view;
    // In a pit arena the city has to stop where the void starts, otherwise
    // lit windows end up floating in the darkness below the stage.
    const horizon =
      opts.mode === 'grounded' ? groundTop : Math.min(GAME_HEIGHT - 60, voidTop);

    back.clear();

    // --- sky -----------------------------------------------------------------
    // Deep space at the zenith, violet through the middle, burning at the
    // horizon. Drawn as three bands so any window shape still gets a gradient.
    const skyBottom = opts.mode === 'grounded' ? horizon : GAME_HEIGHT;
    const skyTop = Math.min(top, 0);
    const skyH = Math.max(1, skyBottom - skyTop);
    const b1 = skyTop + skyH * 0.34;
    const b2 = skyTop + skyH * 0.68;

    back.fillGradientStyle(COLORS.SKY_TOP, COLORS.SKY_TOP, COLORS.SKY_MID, COLORS.SKY_MID, 1, 1, 1, 1);
    back.fillRect(left, skyTop, width, b1 - skyTop);
    back.fillGradientStyle(COLORS.SKY_MID, COLORS.SKY_MID, COLORS.SKY_WARM, COLORS.SKY_WARM, 1, 1, 1, 1);
    back.fillRect(left, b1, width, b2 - b1);
    back.fillGradientStyle(COLORS.SKY_WARM, COLORS.SKY_WARM, COLORS.SKY_HORIZON, COLORS.SKY_HORIZON, 1, 1, 1, 1);
    back.fillRect(left, b2, width, skyBottom - b2);

    // Stars, denser towards the zenith.
    for (let i = 0; i < 190; i++) {
      const sx = left + hash01(i * 3.1) * width;
      const sy = skyTop + hash01(i * 7.7 + 5) * (b2 - skyTop) * 0.95;
      const twinkle = hash01(i * 1.7 + 11);
      if (twinkle < 0.45) continue;
      back.fillStyle(twinkle > 0.9 ? 0xffffff : 0xbfd4ff, 0.35 + twinkle * 0.55);
      const size = twinkle > 0.94 ? 3 : 2;
      back.fillRect(sx, sy, size, size);
    }

    // --- the sun --------------------------------------------------------------
    // Glow rings first, then the disc, then the classic banded sunset cut-outs.
    const sunVisible = SUN.y + SUN.r > skyTop && SUN.y - SUN.r < skyBottom;
    if (sunVisible) {
      back.fillStyle(COLORS.SUN_GLOW, 0.1);
      back.fillCircle(SUN.x, SUN.y, SUN.r * 1.55);
      back.fillStyle(COLORS.SUN_GLOW, 0.14);
      back.fillCircle(SUN.x, SUN.y, SUN.r * 1.2);
      back.fillStyle(COLORS.SUN_CORE, 1);
      back.fillCircle(SUN.x, SUN.y, SUN.r);
      back.fillStyle(COLORS.SUN_MID, 1);
      back.fillCircle(SUN.x, SUN.y + SUN.r * 0.34, SUN.r * 0.94);
    }

    // --- skyline --------------------------------------------------------------
    // Far layer: blue-violet haze. Near layer: near-black with lit windows.
    const drawSkyline = (color: number, heightScale: number, yOffset: number, visible: boolean) => {
      back.fillStyle(color, 1);
      // Windows stay in the sky band: below this the arena's own platforms and
      // crates take over, and stray lit windows there read as noise.
      const windowBottom = Math.min(horizon - 12, GAME_HEIGHT - 200);
      const pattern = GAME_WIDTH;
      const firstTile = Math.floor(left / pattern) - 1;
      const lastTile = Math.ceil(right / pattern) + 1;
      for (let tile = firstTile; tile <= lastTile; tile++) {
        const offset = tile * pattern;
        for (const b of SKYLINE_BUILDINGS) {
          const bx = offset + b.x;
          if (bx + b.w < left || bx > right) continue;
          const bh = Math.round(b.h * heightScale);
          const by = horizon + yOffset - bh;
          back.fillRect(bx, by, b.w, bh + Math.abs(yOffset) + 6);
          if (!visible) continue;
          // Lit windows on the near layer.
          for (let wy = by + 12; wy < windowBottom; wy += 18) {
            for (let wx = bx + 8; wx < bx + b.w - 10; wx += 14) {
              const n = hash01(wx * 0.37 + wy * 1.11 + tile * 5.7);
              if (n < 0.55) continue;
              back.fillStyle(n > 0.9 ? COLORS.WINDOW_BRIGHT : COLORS.WINDOW, n > 0.9 ? 0.95 : 0.7);
              back.fillRect(wx, wy, 6, 8);
              back.fillStyle(color, 1);
            }
          }
        }
      }
    };
    drawSkyline(COLORS.CITY_FAR, 1.22, 26, false);
    drawSkyline(COLORS.CITY_NEAR, 1, 0, true);

    // Haze band where the city meets the sun, so the skyline sits *in* the light.
    back.fillStyle(COLORS.SKY_HORIZON, 0.22);
    back.fillRect(left, horizon - 120, width, 120);

    if (opts.mode === 'grounded') {
      // --- earth cut-away ------------------------------------------------------
      const strata: Array<{ y: number; h: number; color: number }> = [
        { y: groundTop, h: 6, color: COLORS.GRASS_TOP },
        { y: groundTop + 6, h: 4, color: COLORS.GRASS_SHADOW },
        { y: groundTop + 10, h: 16, color: COLORS.DIRT_BASE },
        { y: groundTop + 26, h: GROUND_HEIGHT - 26, color: COLORS.BEDROCK_BASE },
      ];
      for (const band of strata) {
        back.fillStyle(band.color, 1);
        back.fillRect(left, band.y, width, band.h);
      }
      // Grass highlight + tufts.
      back.fillStyle(COLORS.GRASS_HIGHLIGHT, 1);
      back.fillRect(left, groundTop, width, 3);
      for (let gx = Math.floor(left / 16) * 16; gx < right; gx += 16) {
        const n = hash01(gx * 0.11);
        if (n < 0.55) continue;
        back.fillStyle(COLORS.GRASS_HIGHLIGHT, 0.9);
        back.fillRect(gx + 3, groundTop - 2, 2, 2);
        back.fillStyle(COLORS.GRASS_SHADOW, 1);
        back.fillRect(gx + 9, groundTop + 6, 3, 2);
      }

      const rockTop = groundTop + GROUND_HEIGHT;
      if (bottom > rockTop) {
        back.fillGradientStyle(
          COLORS.BEDROCK_BASE,
          COLORS.BEDROCK_BASE,
          0x07070e,
          0x07070e,
          1,
          1,
          1,
          1
        );
        back.fillRect(left, rockTop, width, bottom - rockTop);

        const rockH = bottom - rockTop;
        for (let gx = Math.floor(left / 22) * 22; gx < right; gx += 22) {
          const seed = Math.abs((gx * 2654435761) % 97);
          const depth = rockTop + 8 + (seed % Math.max(1, Math.floor(rockH - 14)));
          const wide = 6 + (seed % 9);
          back.fillStyle(seed % 3 === 0 ? COLORS.BEDROCK_LIGHT : COLORS.BEDROCK_DARK, 0.85);
          back.fillRect(gx + (seed % 7), depth, wide, 3 + (seed % 4));
        }
        back.fillStyle(0x07070e, 0.55);
        for (let ly = rockTop + 22; ly < bottom; ly += 34) {
          back.fillRect(left, ly, width, 2);
        }
      }
    } else {
      // --- pit ---------------------------------------------------------------
      const fadeTop = Math.min(GAME_HEIGHT - 60, voidTop);
      const solidTop = GAME_HEIGHT + 150;
      const voidBottom = Math.max(bottom, solidTop) + 4;
      back.fillGradientStyle(0x120a22, 0x120a22, 0x030308, 0x030308, 0.85, 0.85, 1, 1);
      back.fillRect(left, fadeTop, width, Math.max(8, solidTop - fadeTop));
      back.fillStyle(0x030308, 1);
      back.fillRect(left, solidTop, width, Math.max(0, voidBottom - solidTop));
      back.fillStyle(COLORS.SKY_HORIZON, 0.5);
      back.fillRect(left, fadeTop, width, 3);
    }

    // --- vignette -------------------------------------------------------------
    vignette.clear();
    const vTop = view.top + view.height * 0.2;
    const vBot = view.bottom - view.height * 0.22;
    vignette.fillGradientStyle(0x05040a, 0x05040a, 0x05040a, 0x05040a, 0.5, 0.5, 0, 0);
    vignette.fillRect(left, view.top, width, vTop - view.top);
    vignette.fillGradientStyle(0x05040a, 0x05040a, 0x05040a, 0x05040a, 0, 0, 0.55, 0.55);
    vignette.fillRect(left, vBot, width, view.bottom - vBot);
    const vLeft = left + view.width * 0.12;
    const vRight = right - view.width * 0.12;
    vignette.fillGradientStyle(0x05040a, 0x05040a, 0x05040a, 0x05040a, 0.45, 0, 0.45, 0);
    vignette.fillRect(left, view.top, vLeft - left, view.height);
    vignette.fillGradientStyle(0x05040a, 0x05040a, 0x05040a, 0x05040a, 0, 0.45, 0, 0.45);
    vignette.fillRect(vRight, view.top, right - vRight, view.height);

    if (front) {
      front.clear();
      const fogTop = GAME_HEIGHT - 8;
      const fogBottom = Math.max(bottom + 40, GAME_HEIGHT + 120);
      front.fillGradientStyle(0x030308, 0x030308, 0x030308, 0x030308, 0, 0, 0.9, 0.9);
      front.fillRect(left, fogTop, width, fogBottom - fogTop);
    }
  };

  relayout();
  scene.scale.on('resize', relayout);
  const destroy = () => {
    scene.scale.off('resize', relayout);
    back.destroy();
    vignette.destroy();
    front?.destroy();
  };
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, destroy);

  return { relayout, destroy };
}

export function createPixelText(
  scene: Phaser.Scene,
  x: number,
  y: number,
  text: string,
  opts: {
    fontSize: number;
    color?: string;
    shadowOffset?: number;
    align?: 'left' | 'center' | 'right';
    originX?: number;
    originY?: number;
    strokeThickness?: number;
  }
): Phaser.GameObjects.Text {
  const shadow = opts.shadowOffset ?? 4;
  const obj = scene.add.text(x, y, text, {
    fontFamily: '"Courier New", "Lucida Console", monospace',
    fontSize: `${opts.fontSize}px`,
    fontStyle: 'bold',
    color: opts.color ?? '#ffffff',
    align: opts.align ?? 'center',
    stroke: '#000000',
    strokeThickness: opts.strokeThickness ?? Math.max(4, Math.round(opts.fontSize * 0.14)),
    shadow: {
      offsetX: shadow,
      offsetY: shadow,
      color: '#000000',
      blur: 0,
      stroke: true,
      fill: true,
    },
  });
  obj.setOrigin(opts.originX ?? 0.5, opts.originY ?? 0.5);
  return obj;
}

export function createReturnButton(
  scene: Phaser.Scene,
  onReturn: () => void,
  depth = 500
): Phaser.GameObjects.Image {
  const btn = scene.add
    .image(20, GAME_HEIGHT - 20, 'back_arrow')
    .setDisplaySize(56, 46)
    .setOrigin(0, 1)
    .setDepth(depth)
    .setInteractive(
      new Phaser.Geom.Rectangle(-18, -18, 128, 112),
      Phaser.Geom.Rectangle.Contains
    );
  const baseScaleX = btn.scaleX;
  const baseScaleY = btn.scaleY;
  if (btn.input) {
    btn.input.cursor = 'pointer';
  }

  btn.on('pointerover', () => btn.setScale(baseScaleX * 1.1, baseScaleY * 1.1));
  btn.on('pointerout', () => btn.setScale(baseScaleX, baseScaleY));
  btn.on('pointerdown', () => onReturn());
  return btn;
}
