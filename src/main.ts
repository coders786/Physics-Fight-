import Phaser from 'phaser';
import { COLORS, GRAVITY_Y } from './game/constants';
import { ArenaScene } from './game/scenes/ArenaScene';
import { ControlsScene } from './game/scenes/ControlsScene';
import { TitleScene } from './game/scenes/TitleScene';

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game-root',
  width: '100%',
  height: '100%',
  backgroundColor: COLORS.SKY_HEX,
  pixelArt: false,
  antialias: true,
  roundPixels: false,
  fps: {
    target: 90,
    min: 30,
    smoothStep: true,
  },
  scale: {
    // RESIZE keeps the canvas exactly the size of the window (no letterboxing
    // on window changes); the camera does the aspect-fit inside the canvas.
    mode: Phaser.Scale.RESIZE,
    autoCenter: Phaser.Scale.NO_CENTER,
  },
  physics: {
    default: 'matter',
    matter: {
      gravity: { x: 0, y: GRAVITY_Y },
      enableSleeping: true,
      positionIterations: 6,
      velocityIterations: 4,
      constraintIterations: 2,
    },
  },
  scene: [TitleScene, ControlsScene, ArenaScene],
};

const game = new Phaser.Game(config);

/**
 * Keep a preview pane honest.
 *
 * If the HMR socket cannot connect (sandboxed iframe, proxied host), nothing
 * tells an open tab that the code changed — it keeps rendering the build it was
 * loaded with, which looks exactly like "my fix did nothing". Polling the dev
 * server's build stamp over plain HTTP lets the page reload itself instead.
 */
if (import.meta.env.DEV) {
  let knownStamp: string | null = null;
  const pollBuildStamp = async (): Promise<void> => {
    try {
      const res = await fetch('/__build', { cache: 'no-store' });
      if (res.ok) {
        const stamp = (await res.text()).trim();
        if (knownStamp === null) knownStamp = stamp;
        else if (stamp !== knownStamp) {
          knownStamp = stamp;
          window.location.reload();
          return;
        }
      }
    } catch {
      // Dev server restarting: try again on the next tick.
    }
    window.setTimeout(() => void pollBuildStamp(), 1500);
  };
  window.setTimeout(() => void pollBuildStamp(), 1500);
}

/**
 * Keeps the canvas glued to its container.
 *
 * Phaser only re-sizes on a *window* resize, so a game embedded in a panel,
 * iframe or flex/grid cell can be left rendering at a stale size (the classic
 * symptom: HUD laid out for an old width, arena clipped at one edge). This
 * watches the parent element itself, plus a low-frequency self-heal so a boot
 * inside a zero/short-lived layout is corrected as soon as the host settles.
 */
const syncCanvasSize = (): void => {
  const parent = (document.getElementById('game-root') ?? document.body) as HTMLElement;
  const w = Math.max(1, Math.floor(parent.clientWidth || window.innerWidth));
  const h = Math.max(1, Math.floor(parent.clientHeight || window.innerHeight));
  if (Math.abs(game.scale.width - w) > 1 || Math.abs(game.scale.height - h) > 1) {
    game.scale.resize(w, h);
  }
};

const hostElement = document.getElementById('game-root') ?? document.body;
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => syncCanvasSize()).observe(hostElement);
}
window.addEventListener('resize', syncCanvasSize);
window.addEventListener('orientationchange', syncCanvasSize);
window.visualViewport?.addEventListener('resize', syncCanvasSize);
// Backstop for hosts that resize without firing any event (CSS zoom, panel
// transitions, iframes inside transformed containers).
window.setInterval(syncCanvasSize, 400);
syncCanvasSize();

// Debug hook (opt-in via ?debug=1) so headless tooling can drive scenes directly.
if (new URLSearchParams(window.location.search).get('debug') === '1') {
  (window as unknown as { __game?: Phaser.Game }).__game = game;
}
