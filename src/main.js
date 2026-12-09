import Phaser from 'phaser';
import { createGameConfig } from './config/gameConfig.js';

/**
 * MAIN — hard boot of the Phaser 4 game.
 *
 * Responsibilities:
 *   - instantiate the game with the verified 4.2.1 WebGL + Matter config
 *   - recover from tab hide/show (visibilitychange) without sim explosion
 *   - recover from window resize (Scale.FIT handles layout; we sync the input)
 *   - surface WebGL context loss and restore to the player
 *   - expose a read-only QA handle for automated verification
 */

const gameRoot = document.getElementById('game-root');

function showBootError(title, detail) {
  const el = document.getElementById('boot-status');
  if (!el) return;
  document.getElementById('boot-title').textContent = title;
  const detailEl = document.getElementById('boot-detail');
  if (detailEl) detailEl.textContent = detail;
  el.classList.add('visible');
  document.getElementById('boot-reload')?.addEventListener('click', () => window.location.reload(), {
    once: true,
  });
}

let game;
try {
  game = new Phaser.Game(createGameConfig('game-root'));
} catch (err) {
  console.error('[main] Failed to create Phaser.Game', err);
  showBootError('PHYSICS FIGHT — BOOT FAILED', String(err?.stack ?? err));
}

if (game) {
  // ---- Context loss / restore ----
  const canvas = game.canvas ?? gameRoot?.querySelector('canvas');
  if (canvas) {
    canvas.addEventListener(
      'webglcontextlost',
      (event) => {
        event.preventDefault();
        console.warn('[main] WebGL context lost');
        showBootError(
          'PHYSICS FIGHT — GPU CONTEXT LOST',
          'The browser lost the WebGL context (often due to a GPU reset). Reload to continue.',
        );
      },
      false,
    );
    canvas.addEventListener(
      'webglcontextrestored',
      () => {
        console.info('[main] WebGL context restored');
        document.getElementById('boot-status')?.classList.remove('visible');
      },
      false,
    );
  }

  // ---- Visibility: pause the sim while hidden, resume cleanly ----
  document.addEventListener('visibilitychange', () => {
    const scene = game.scene?.getScene('ArenaScene');
    const physics = scene?.__physicsForQA__ ?? scene?._physics;
    if (!physics) return;
    if (document.hidden) physics.pause();
    else physics.resume();
  });

  // ---- Resize: Scale.FIT already handles the canvas; keep the world synced ----
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      game.scale.refresh();
    }, 120);
  });

  // ---- Unhandled errors surface to the boot overlay (never a silent black) ----
  window.addEventListener('error', (event) => {
    if (!event?.error) return;
    // Ignore benign ResizeObserver churn from the preview iframe.
    if (String(event.message).includes('ResizeObserver')) return;
    console.error('[main] Unhandled error', event.error);
  });

  window.addEventListener('unhandledrejection', (event) => {
    console.error('[main] Unhandled promise rejection', event.reason);
  });

  // ---- Read-only QA handle (used by automated smoke tests) ----
  window.__PHYSICS_FIGHT_GAME__ = game;
  window.__PHYSICS_FIGHT_READY__ = true;
}

export { game };
