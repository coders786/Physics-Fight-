import Phaser from 'phaser';

export interface PadState {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  fire: boolean;
  dash: boolean;
}

export interface PadEdges {
  up: boolean;
  dash: boolean;
  fire: boolean;
}

export interface ViewRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const emptyPad = (): PadState => ({
  left: false,
  right: false,
  up: false,
  down: false,
  fire: false,
  dash: false,
});

const emptyEdges = (): PadEdges => ({ up: false, dash: false, fire: false });

/**
 * On-screen controls for phones and tablets.
 *
 * Two mirrored clusters (one per fighter) sit in the bottom corners: a
 * four-way pad plus FIRE and DASH. They are invisible on keyboard/desktop and
 * light up only when the device actually reports touch input, so the same
 * build plays everywhere instead of shipping a separate mobile version.
 */
export class TouchControls {
  public readonly p1 = emptyPad();
  public readonly p2 = emptyPad();
  public enabled = false;

  private readonly scene: Phaser.Scene;
  private readonly p1Edges = emptyEdges();
  private readonly p2Edges = emptyEdges();
  private objects: Phaser.GameObjects.GameObject[] = [];
  private padRadius = 22;
  private clusterKey = '';

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.enabled = detectTouch();
    if (this.enabled) {
      // Several fingers must be able to press move + fire + dash at once.
      this.scene.input.addPointer(4);
    }
  }

  /** True while any fighter is being steered by touch (used for HUD hints). */
  public get active(): boolean {
    return this.enabled;
  }

  public consumeEdges(): { p1: PadEdges; p2: PadEdges } {
    const snapshot = {
      p1: { ...this.p1Edges },
      p2: { ...this.p2Edges },
    };
    this.resetEdges(this.p1Edges);
    this.resetEdges(this.p2Edges);
    return snapshot;
  }

  /** Releases everything (scene shutdown / pause). */
  public releaseAll(): void {
    for (const pad of [this.p1, this.p2]) {
      pad.left = pad.right = pad.up = pad.down = pad.fire = pad.dash = false;
    }
    this.resetEdges(this.p1Edges);
    this.resetEdges(this.p2Edges);
  }

  /**
   * Rebuilds the clusters for the current viewport. Everything is sized in
   * screen pixels and divided back out by the camera zoom, so the controls look
   * the same on a phone, a tablet or a desktop touchscreen.
   */
  public layout(view: ViewRect, zoom = 1): void {
    if (!this.enabled) return;
    const z = Math.max(0.2, zoom);
    const screenW = view.width * z;
    const screenH = view.height * z;
    // Big thumbs, but never so big that the two clusters meet in the middle.
    const radiusWorld = Math.min(
      Phaser.Math.Clamp(Math.min(screenW, screenH) * 0.055, 18, 30) / z,
      view.width * 0.037,
      view.height * 0.1
    );
    const key = `${Math.round(view.left)}:${Math.round(view.top)}:${Math.round(
      view.width
    )}:${Math.round(view.height)}:${Math.round(radiusWorld * 10)}`;
    if (key === this.clusterKey) return;
    this.clusterKey = key;
    this.padRadius = radiusWorld;

    this.destroy();
    const gap = radiusWorld * 2.3;
    const padHalf = gap + radiusWorld;
    const margin = Math.min(view.width, view.height) * 0.03 + radiusWorld * 0.5;
    const centerY = view.top + view.height - margin - padHalf;
    const leftCenterX = view.left + margin + padHalf;
    const rightCenterX = view.left + view.width - margin - padHalf;
    this.buildCluster(1, leftCenterX, centerY, radiusWorld, gap, 1, z);
    this.buildCluster(2, rightCenterX, centerY, radiusWorld, gap, -1, z);
  }

  private resetEdges(edges: PadEdges): void {
    edges.up = false;
    edges.dash = false;
    edges.fire = false;
  }

  private destroy(): void {
    for (const obj of this.objects) obj.destroy();
    this.objects = [];
    this.releaseAll();
  }

  public destroyAll(): void {
    this.destroy();
    this.clusterKey = '';
  }

  private buildCluster(
    id: 1 | 2,
    centerX: number,
    centerY: number,
    radius: number,
    gap: number,
    dir: 1 | -1,
    zoom: number
  ): void {
    const pad = id === 1 ? this.p1 : this.p2;
    const edges = id === 1 ? this.p1Edges : this.p2Edges;
    const accent = id === 1 ? 0x6b6be8 : 0xee6b5b;
    const padHalf = gap + radius;
    const padColor = 0x0b1d1c;

    // --- four-way pad
    this.button(centerX, centerY - gap, radius, '▲', padColor, () => {
      pad.up = true;
      edges.up = true;
    }, () => {
      pad.up = false;
    });
    this.button(centerX, centerY + gap, radius, '▼', padColor, () => {
      pad.down = true;
    }, () => {
      pad.down = false;
    });
    this.button(centerX - gap, centerY, radius, '◀', padColor, () => {
      pad.left = true;
    }, () => {
      pad.left = false;
    });
    this.button(centerX + gap, centerY, radius, '▶', padColor, () => {
      pad.right = true;
    }, () => {
      pad.right = false;
    });

    // --- FIRE above DASH, stacked beside the pad so nothing overlaps
    const fireR = radius * 1.12;
    const dashR = radius * 0.9;
    const stackGap = 6 / Math.max(0.3, zoom);
    const actionX = centerX + dir * (padHalf + stackGap + Math.max(fireR, dashR) * 0.9);
    const fireY = centerY - (fireR + stackGap * 0.5);
    const dashY = centerY + (dashR + stackGap * 0.5);
    this.button(
      actionX,
      fireY,
      fireR,
      'FIRE',
      accent,
      () => {
        pad.fire = true;
        edges.fire = true;
      },
      () => {
        pad.fire = false;
      },
      true
    );
    this.button(
      actionX,
      dashY,
      dashR,
      'DASH',
      padColor,
      () => {
        pad.dash = true;
        edges.dash = true;
      },
      () => {
        pad.dash = false;
      },
      true
    );
  }

  private button(
    x: number,
    y: number,
    radius: number,
    label: string,
    color: number,
    onDown: () => void,
    onUp: () => void,
    wide = false
  ): void {
    const circle = this.scene.add
      .circle(x, y, radius, color, wide ? 0.45 : 0.3)
      .setStrokeStyle(Math.max(2, radius * 0.09), 0xffffff, 0.55)
      .setDepth(500)
      // Hit area is in the shape's local space (origin at its top-left corner).
      .setInteractive(new Phaser.Geom.Circle(radius, radius, radius), Phaser.Geom.Circle.Contains);
    const text = this.scene.add
      .text(x, y, label, {
        fontFamily: 'monospace',
        fontSize: `${Math.max(9, Math.round(radius * (wide ? 0.52 : 0.72)))}px`,
        color: '#ffffff',
      })
      .setOrigin(0.5)
      .setDepth(501);

    const release = () => onUp();
    circle.on('pointerdown', () => {
      circle.setFillStyle(color, 0.72);
      onDown();
    });
    circle.on('pointerup', () => {
      circle.setFillStyle(color, wide ? 0.45 : 0.3);
      release();
    });
    circle.on('pointerout', () => {
      circle.setFillStyle(color, wide ? 0.45 : 0.3);
      release();
    });
    circle.on('pointerupoutside', () => {
      circle.setFillStyle(color, wide ? 0.45 : 0.3);
      release();
    });

    this.objects.push(circle, text);
  }

  /** Radius the clusters were built with (for HUD spacing decisions). */
  public get radius(): number {
    return this.padRadius;
  }
}

/** Best-effort touch detection that also covers tablets with a mouse. */
export function detectTouch(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator;
  const coarse = typeof window.matchMedia === 'function'
    ? window.matchMedia('(pointer: coarse)').matches
    : false;
  const points = typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0;
  return coarse || points > 0;
}
