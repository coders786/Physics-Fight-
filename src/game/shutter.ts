import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from './constants';

let transitioning = false;

export function transitionWithShutter(
  scene: Phaser.Scene,
  toScene: string,
  toData?: Record<string, unknown>
): void {
  if (transitioning) return;
  transitioning = true;

  const halfH = GAME_HEIGHT / 2;
  const barW = GAME_WIDTH + 4800;
  const barH = halfH + 2400;
  const topBar = scene.add
    .rectangle(GAME_WIDTH / 2, -barH / 2, barW, barH, 0x000000)
    .setDepth(1000)
    .setScrollFactor(0);
  const botBar = scene.add
    .rectangle(GAME_WIDTH / 2, GAME_HEIGHT + barH / 2, barW, barH, 0x000000)
    .setDepth(1000)
    .setScrollFactor(0);

  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    transitioning = false;
  });

  scene.tweens.add({
    targets: topBar,
    y: halfH - barH / 2 + 4,
    duration: 240,
    ease: 'Quad.easeIn',
  });
  scene.tweens.add({
    targets: botBar,
    y: halfH + barH / 2 - 4,
    duration: 240,
    ease: 'Quad.easeIn',
    onComplete: () => {
      scene.time.delayedCall(150, () => {
        transitioning = false;
        scene.scene.start(toScene, { ...(toData ?? {}), shutterReveal: true });
      });
    },
  });
}

export function playShutterReveal(scene: Phaser.Scene, data?: { shutterReveal?: boolean }): void {
  transitioning = false;
  if (!data?.shutterReveal) return;
  const halfH = GAME_HEIGHT / 2;
  const barW = GAME_WIDTH + 4800;
  const barH = halfH + 2400;
  const topBar = scene.add
    .rectangle(GAME_WIDTH / 2, halfH - barH / 2 + 4, barW, barH, 0x000000)
    .setDepth(1000)
    .setScrollFactor(0);
  const botBar = scene.add
    .rectangle(GAME_WIDTH / 2, halfH + barH / 2 - 4, barW, barH, 0x000000)
    .setDepth(1000)
    .setScrollFactor(0);

  scene.tweens.add({
    targets: topBar,
    y: -barH / 2,
    duration: 240,
    ease: 'Quad.easeOut',
    onComplete: () => topBar.destroy(),
  });
  scene.tweens.add({
    targets: botBar,
    y: GAME_HEIGHT + barH / 2,
    duration: 240,
    ease: 'Quad.easeOut',
    onComplete: () => botBar.destroy(),
  });
}
