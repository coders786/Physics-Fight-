import Phaser from 'phaser';
import { COLORS, GAME_HEIGHT, GAME_WIDTH } from './constants';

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

export function fitWorldCamera(scene: Phaser.Scene): () => void {
  const apply = () => {
    const cam = scene.cameras.main;
    if (!cam) return;
    const vw = scene.scale.width || GAME_WIDTH;
    const vh = scene.scale.height || GAME_HEIGHT;
    const zoom = Math.min(vw / GAME_WIDTH, vh / GAME_HEIGHT);
    cam.setZoom(zoom);
    cam.centerOn(GAME_WIDTH / 2, GAME_HEIGHT / 2);
  };
  apply();
  scene.scale.on('resize', apply);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    scene.scale.off('resize', apply);
  });
  return apply;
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

  // Side/vertical margin fills only when aspect ratio overflows 16:9
  const leftSky = scene.add.rectangle(-1200, GAME_HEIGHT / 2, 2400, GAME_HEIGHT + 2400, COLORS.SKY);
  const rightSky = scene.add.rectangle(GAME_WIDTH + 1200, GAME_HEIGHT / 2, 2400, GAME_HEIGHT + 2400, COLORS.SKY);
  const leftLine = scene.add.rectangle(-1200, GAME_HEIGHT - 255 + 1200, 2400, 2400, COLORS.SKYLINE);
  const rightLine = scene.add.rectangle(GAME_WIDTH + 1200, GAME_HEIGHT - 235 + 1200, 2400, 2400, COLORS.SKYLINE);
  const topSky = scene.add.rectangle(GAME_WIDTH / 2, -600, GAME_WIDTH, 1200, COLORS.SKY);
  const botLine = scene.add.rectangle(GAME_WIDTH / 2, GAME_HEIGHT + 600, GAME_WIDTH, 1200, COLORS.SKYLINE);
  const mainImg = scene.add.image(GAME_WIDTH / 2, GAME_HEIGHT / 2, texKey);

  container.add([leftSky, rightSky, topSky, botLine, leftLine, rightLine, mainImg]);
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
