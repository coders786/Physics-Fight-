import Phaser from 'phaser';
import { COLORS, GAME_HEIGHT, GAME_WIDTH, GROUND_HEIGHT } from './constants';

const SKYLINE_BUILDINGS = [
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

/**
 * Paints the area outside the 1280x720 stage so any window shape looks
 * deliberate: sky + tiled skyline always, then either continuous earth strata
 * (grounded arenas) or a full-height void gradient (abyss arenas), plus an
 * optional foreground fog that swallows falling fighters.
 */
export function createViewportBackdrop(
  scene: Phaser.Scene,
  opts: ViewportBackdropOptions
): ViewportBackdrop {
  const back = scene.add.graphics().setDepth(-1000);
  const front = opts.mode === 'abyss' && opts.foregroundVoid !== false
    ? scene.add.graphics().setDepth(380)
    : undefined;
  const groundTop = opts.groundTop ?? GAME_HEIGHT - GROUND_HEIGHT;
  const voidTop = opts.voidTop ?? GAME_HEIGHT - 70;

  const relayout = () => {
    const view = getWorldView(scene);
    const { left, right, top, bottom, width, height } = view;

    back.clear();

    // 1. Sky across the whole viewport. Tall/narrow windows expose a lot of
    // sky above the stage, so darken it towards the zenith instead of leaving
    // a flat teal wall.
    back.fillStyle(COLORS.SKY, 1);
    back.fillRect(left, top, width, height);
    if (top < -40) {
      const zenith = Math.min(top, -40);
      back.fillGradientStyle(COLORS.SKY, COLORS.SKY, 0x2c726d, 0x2c726d, 1, 1, 0, 0);
      back.fillRect(left, zenith, width, Math.max(0, -40 - zenith));
    }

    // 2. Repeating skyline silhouette (the 1280-wide pattern tiles seamlessly)
    back.fillStyle(COLORS.SKYLINE, 1);
    const pattern = GAME_WIDTH;
    const firstTile = Math.floor(left / pattern) - 1;
    const lastTile = Math.ceil(right / pattern) + 1;
    for (let tile = firstTile; tile <= lastTile; tile++) {
      const offset = tile * pattern;
      for (const b of SKYLINE_BUILDINGS) {
        const bx = offset + b.x;
        if (bx + b.w < left || bx > right) continue;
        back.fillRect(bx, GAME_HEIGHT - b.h, b.w, b.h);
      }
    }

    if (opts.mode === 'grounded') {
      // 3a. Continuous earth strata so the floor never ends at the arena edge
      const strata: Array<{ y: number; h: number; color: number }> = [
        { y: groundTop, h: 4, color: COLORS.GRASS_TOP },
        { y: groundTop + 4, h: 3, color: COLORS.GRASS_SHADOW },
        { y: groundTop + 7, h: 14, color: COLORS.DIRT_BASE },
        { y: groundTop + 21, h: GROUND_HEIGHT - 21, color: COLORS.BEDROCK_BASE },
      ];
      for (const band of strata) {
        back.fillStyle(band.color, 1);
        back.fillRect(left, band.y, width, band.h);
      }
      // Underground fades into depth instead of ending in a flat black band.
      // The visible soil is a fixed slab depth so a very tall window sees the
      // plateau drop into darkness rather than an enormous grey wall of earth.
      const rockTop = groundTop + GROUND_HEIGHT;
      const rockSlab = rockTop + 170;
      if (bottom > rockTop) {
        const bandBottom = Math.min(bottom, rockSlab);
        back.fillGradientStyle(
          COLORS.BEDROCK_BASE,
          COLORS.BEDROCK_BASE,
          COLORS.BEDROCK_DARK,
          COLORS.BEDROCK_DARK,
          1,
          1,
          1,
          1
        );
        back.fillRect(left, rockTop, width, bandBottom - rockTop);
        if (bottom > rockSlab) {
          back.fillStyle(0x0a0d0f, 1);
          back.fillRect(left, rockSlab, width, bottom - rockSlab);
        }

        // Deterministic rock speckles so the cut-away reads as earth, not void.
        const rockH = bandBottom - rockTop;
        for (let gx = Math.floor(left / 22) * 22; gx < right; gx += 22) {
          const seed = Math.abs((gx * 2654435761) % 97);
          const depth = rockTop + 8 + (seed % Math.max(1, Math.floor(rockH - 14)));
          const wide = 6 + (seed % 9);
          back.fillStyle(seed % 3 === 0 ? 0x23262b : 0x181b1f, 0.85);
          back.fillRect(gx + (seed % 7), depth, wide, 3 + (seed % 4));
        }
        // Faint horizontal bedding lines
        back.fillStyle(0x0a0c0e, 0.6);
        for (let ly = rockTop + 22; ly < bandBottom; ly += 34) {
          back.fillRect(left, ly, width, 2);
        }
      }
    } else {
      // 3b. Pit: the sky must stop at the arena's lower edge, otherwise the
      // abyss reads as extra floor. Darkness ramps fast and goes solid.
      const fadeTop = Math.min(GAME_HEIGHT - 60, voidTop);
      const solidTop = GAME_HEIGHT + 150;
      const voidBottom = Math.max(bottom, solidTop) + 4;
      back.fillGradientStyle(0x0a1413, 0x0a1413, 0x030606, 0x030606, 0.6, 0.6, 1, 1);
      back.fillRect(left, fadeTop, width, Math.max(8, solidTop - fadeTop));
      back.fillStyle(0x030606, 1);
      back.fillRect(left, solidTop, width, Math.max(0, voidBottom - solidTop));
      // Thin lip so the drop has an edge instead of a gradient smear.
      back.fillStyle(0x0d1a18, 1);
      back.fillRect(left, fadeTop, width, 3);
    }

    if (front) {
      front.clear();
      // Foreground fog: fighters fall behind this and vanish into the pit.
      const fogTop = GAME_HEIGHT - 8;
      const fogBottom = Math.max(bottom + 40, GAME_HEIGHT + 120);
      front.fillGradientStyle(0x030606, 0x030606, 0x030606, 0x030606, 0, 0, 0.85, 0.85);
      front.fillRect(left, fogTop, width, fogBottom - fogTop);
    }
  };

  relayout();
  scene.scale.on('resize', relayout);
  const destroy = () => {
    scene.scale.off('resize', relayout);
    back.destroy();
    front?.destroy();
  };
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, destroy);

  return { relayout, destroy };
}

export function drawArenaBackdrop(scene: Phaser.Scene, depth = -100): Phaser.GameObjects.Container {
  const container = scene.add.container(0, 0).setDepth(depth);
  const texKey = 'arena_backdrop_cached';
  if (!scene.textures.exists(texKey)) {
    const tex = scene.textures.createCanvas(texKey, GAME_WIDTH, GAME_HEIGHT);
    if (tex) {
      const ctx = tex.getContext();
      ctx.fillStyle = COLORS.SKY_HEX;
      ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

      ctx.fillStyle = `#${COLORS.SKYLINE.toString(16).padStart(6, '0')}`;
      for (const b of SKYLINE_BUILDINGS) {
        ctx.fillRect(b.x, GAME_HEIGHT - b.h, b.w, b.h);
      }
      tex.refresh();
    }
  }

  // The margin area is covered by `createViewportBackdrop`, so this only draws
  // the authored 1280x720 stage itself.
  const mainImg = scene.add.image(GAME_WIDTH / 2, GAME_HEIGHT / 2, texKey);

  container.add([mainImg]);
  return container;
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
