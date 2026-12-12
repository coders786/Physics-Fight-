import Phaser from 'phaser';
import { PALETTE, WORLD } from '../config/theme.js';
import { createRng } from '../utils/RandomUtils.js';

/**
 * TEXTURE FACTORY — deterministic offscreen Canvas texture baker.
 *
 * Everything the game renders in Chunk 1 is procedurally painted here: no flat
 * neon rectangles, no placeholder art. Composition rules:
 *   - matte bevel shading (top-left light, bottom-right shade)
 *   - subtle grain / plank / rivet detail at 1x and 2x
 *   - wide palette of industrial slate + arena materials
 *
 * Chunk 3 replaces the lower-detail entries with full 3-tier atlas art while
 * keeping the same texture KEYS, so no gameplay code changes.
 */

const DEG = Math.PI / 180;

function hex(color, alpha = 1) {
  const c = Phaser.Display.Color.IntegerToColor(color);
  return alpha >= 1
    ? `rgb(${c.red},${c.green},${c.blue})`
    : `rgba(${c.red},${c.green},${c.blue},${alpha})`;
}

function shade(color, amount) {
  const c = Phaser.Display.Color.IntegerToColor(color);
  const r = Math.max(0, Math.min(255, Math.round(c.red + 255 * amount)));
  const g = Math.max(0, Math.min(255, Math.round(c.green + 255 * amount)));
  const b = Math.max(0, Math.min(255, Math.round(c.blue + 255 * amount)));
  return `rgb(${r},${g},${b})`;
}

/** Rounded-rect path helper (ctx.roundRect exists in modern browsers; fallback kept). */
function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** Chamfered (cut-corner) path — the signature fighter silhouette. */
function chamferPath(ctx, x, y, w, h, c) {
  ctx.beginPath();
  ctx.moveTo(x + c, y);
  ctx.lineTo(x + w - c, y);
  ctx.lineTo(x + w, y + c);
  ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h);
  ctx.lineTo(x + c, y + h);
  ctx.lineTo(x, y + h - c);
  ctx.lineTo(x, y + c);
  ctx.closePath();
}

function grain(ctx, x, y, w, h, rng, density = 0.55, alpha = 0.06) {
  const count = Math.floor(w * h * 0.02 * density);
  for (let i = 0; i < count; i++) {
    const px = x + Math.floor(rng() * w);
    const py = y + Math.floor(rng() * h);
    const light = rng() > 0.5;
    ctx.fillStyle = light ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha * 1.4})`;
    ctx.fillRect(px, py, 1, 1);
  }
}

/** Inner bevel: light top-left edge, dark bottom-right edge. */
function bevel(ctx, x, y, w, h, topAlpha = 0.22, botAlpha = 0.32, thickness = 3) {
  const grad = ctx.createLinearGradient(x, y, x + w, y + h);
  grad.addColorStop(0, `rgba(255,255,255,${topAlpha})`);
  grad.addColorStop(0.45, 'rgba(255,255,255,0)');
  grad.addColorStop(0.7, 'rgba(0,0,0,0)');
  grad.addColorStop(1, `rgba(0,0,0,${botAlpha})`);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, thickness);
  ctx.fillRect(x, y, thickness, h);
  const grad2 = ctx.createLinearGradient(x, y + h, x + w, y);
  grad2.addColorStop(0, `rgba(0,0,0,${botAlpha})`);
  grad2.addColorStop(0.4, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad2;
  ctx.fillRect(x, y + h - thickness, w, thickness);
  ctx.fillRect(x + w - thickness, y, thickness, h);
}

export class TextureFactory {
  constructor(scene) {
    this.scene = scene;
    this.textures = scene.textures;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
  }

  /** Allocate a canvas texture and hand back a paint function. */
  bake(key, width, height, paint, { smooth = true } = {}) {
    if (this.textures.exists(key)) this.textures.remove(key);
    const canvas = this.canvas;
    canvas.width = Math.max(1, Math.ceil(width));
    canvas.height = Math.max(1, Math.ceil(height));
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = smooth;
    paint(ctx, canvas.width, canvas.height);
    this.textures.addCanvas(key, canvas);
    return key;
  }

  /** Duplicate an existing drawn texture into a second key (sheet → variants). */
  alias(key, fromKey) {
    if (this.textures.exists(key)) this.textures.remove(key);
    const src = this.textures.get(fromKey);
    const image = src.getSourceImage();
    this.bake(key, image.width, image.height, (ctx) => ctx.drawImage(image, 0, 0));
    return key;
  }

  /* ================================================================ */
  /*  SKY, SKYLINE, ATMOSPHERE                                        */
  /* ================================================================ */

  bakeSky(key = 'sky') {
    return this.bake(key, WORLD.WIDTH, WORLD.HEIGHT, (ctx, w, h) => {
      const rng = createRng(0x51a1);
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, hex(PALETTE.SKY_LIGHT));
      g.addColorStop(0.34, hex(PALETTE.SKY));
      g.addColorStop(0.72, hex(0x3a958e));
      g.addColorStop(1, hex(PALETTE.ABYSS));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // Sun haze, top-right.
      const glow = ctx.createRadialGradient(w * 0.78, h * 0.2, 10, w * 0.78, h * 0.2, 420);
      glow.addColorStop(0, 'rgba(232,255,248,0.32)');
      glow.addColorStop(0.3, 'rgba(200,244,236,0.12)');
      glow.addColorStop(1, 'rgba(200,244,236,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      // Long, thin cloud bands — desaturated, low contrast.
      for (let i = 0; i < 14; i++) {
        const cy = 40 + rng() * h * 0.62;
        const cw = 140 + rng() * 380;
        const ch = 5 + rng() * 16;
        const cx = rng() * w - cw / 2;
        ctx.fillStyle = `rgba(255,255,255,${0.025 + rng() * 0.045})`;
        ctx.beginPath();
        ctx.ellipse(cx + cw / 2, cy, cw / 2, ch / 2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(15,80,74,${0.02 + rng() * 0.03})`;
        ctx.beginPath();
        ctx.ellipse(cx + cw / 2, cy + ch * 0.55, cw / 2.2, ch / 3, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // Dust specks float in the upper air.
      for (let i = 0; i < 90; i++) {
        ctx.fillStyle = `rgba(255,255,255,${0.03 + rng() * 0.05})`;
        ctx.fillRect(rng() * w, 30 + rng() * h * 0.55, 1 + rng(), 1 + rng());
      }
    });
  }

  bakeSkyline(key = 'skyline', { near = true } = {}) {
    const width = WORLD.WIDTH;
    const height = 360;
    return this.bake(key, width, height, (ctx, w, h) => {
      const rng = createRng(near ? 0x77c0de : 0x1badc0de);
      const base = near ? PALETTE.SKYLINE : 0x3f9f96;
      const body = near ? hex(base) : 'rgba(70,170,160,0.55)';
      const dark = near ? shade(base, -0.09) : 'rgba(56,150,141,0.4)';
      const light = near ? shade(base, 0.05) : 'rgba(96,190,180,0.4)';

      // Ground band.
      ctx.fillStyle = body;
      ctx.fillRect(0, h - 26, w, 26);

      let x = -30;
      while (x < w) {
        const bw = Math.floor((52 + rng() * 118) * (near ? 1 : 0.8));
        const bh = Math.floor((near ? 70 : 110) + rng() * (near ? 210 : 150));
        const y = h - bh;
        ctx.fillStyle = body;
        ctx.fillRect(x, y, bw, bh);

        // Top ledge + rooftop furniture.
        ctx.fillStyle = light;
        ctx.fillRect(x, y, bw, 4);
        ctx.fillStyle = dark;
        ctx.fillRect(x + bw - 4, y, 4, bh);
        if (rng() > 0.5) {
          // Water tower / crane stub.
          const tw = 18 + rng() * 12;
          ctx.fillStyle = body;
          ctx.fillRect(x + 10 + rng() * (bw - 30), y - tw, 9, tw);
          ctx.fillStyle = dark;
          ctx.fillRect(x + 10, y - tw + 2, 6, 2);
        }
        if (rng() > 0.62) {
          // Antenna with faint red beacon.
          const ax = x + bw * 0.5;
          ctx.fillStyle = dark;
          ctx.fillRect(ax, y - 26 - rng() * 18, 2, 28);
          ctx.fillStyle = 'rgba(255,140,110,0.5)';
          ctx.fillRect(ax - 2, y - 30, 5, 3);
        }
        // Window grid (low contrast; the scene darkens these later).
        const cols = Math.floor(bw / 14);
        const rows = Math.floor(bh / 20);
        for (let cx = 0; cx < cols; cx++) {
          for (let cy = 0; cy < rows; cy++) {
            if (rng() > 0.74) {
              ctx.fillStyle = `rgba(255,246,205,${near ? 0.09 : 0.05})`;
              ctx.fillRect(x + 7 + cx * 14, y + 11 + cy * 20, 5, 7);
            } else if (rng() > 0.6) {
              ctx.fillStyle = `rgba(0,0,0,${near ? 0.05 : 0.03})`;
              ctx.fillRect(x + 7 + cx * 14, y + 11 + cy * 20, 5, 7);
            }
          }
        }
        x += bw + 2 + Math.floor(rng() * 12);
      }

      // Fade the skyline bottom into haze.
      const fog = ctx.createLinearGradient(0, h - 90, 0, h);
      fog.addColorStop(0, 'rgba(25,65,66,0)');
      fog.addColorStop(1, 'rgba(25,65,66,0.36)');
      ctx.fillStyle = fog;
      ctx.fillRect(0, h - 90, w, 90);
    });
  }

  bakeMist(key = 'mist_band') {
    return this.bake(key, WORLD.WIDTH, 170, (ctx, w, h) => {
      const rng = createRng(0x0bad5eaa);
      for (let i = 0; i < 46; i++) {
        const cx = rng() * w;
        const cy = h * 0.5 + (rng() - 0.5) * h * 0.7;
        const rx = 40 + rng() * 130;
        const ry = 8 + rng() * 22;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rx);
        g.addColorStop(0, `rgba(190,236,228,${0.03 + rng() * 0.04})`);
        g.addColorStop(1, 'rgba(190,236,228,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  /** Hard vignette frame used to seat the playfield inside the viewport. */
  bakeVignette(key = 'vignette') {
    return this.bake(key, WORLD.WIDTH, WORLD.HEIGHT, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h * 0.46, h * 0.28, w / 2, h * 0.52, h * 0.92);
      g.addColorStop(0, 'rgba(6,20,21,0)');
      g.addColorStop(0.7, 'rgba(6,20,21,0.12)');
      g.addColorStop(1, 'rgba(6,20,21,0.46)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      // Corner bracket framing.
      ctx.strokeStyle = 'rgba(21,54,55,0.55)';
      ctx.lineWidth = 2;
      const pad = 22;
      const len = 54;
      ctx.beginPath();
      ctx.moveTo(pad, pad + len);
      ctx.lineTo(pad, pad);
      ctx.lineTo(pad + len, pad);
      ctx.moveTo(w - pad - len, pad);
      ctx.lineTo(w - pad, pad);
      ctx.lineTo(w - pad, pad + len);
      ctx.stroke();

      // Bottom abyss gradient.
      const abyss = ctx.createLinearGradient(0, h * 0.72, 0, h);
      abyss.addColorStop(0, 'rgba(20,58,59,0)');
      abyss.addColorStop(1, 'rgba(16,46,47,0.72)');
      ctx.fillStyle = abyss;
      ctx.fillRect(0, h * 0.72, w, h * 0.28);
    });
  }

  /* ================================================================ */
  /*  FIGHTERS                                                        */
  /* ================================================================ */

  /**
   * 52x52 chamfered fighter.
   * Frames generated: idle, breathe, crouch, jump, fall, hurt, flash, ko.
   * Includes a 4x4 black square "eye" pair and rim lighting baked in.
   */
  bakeFighterSheet(playerId, accentColor) {
    const size = 52;
    const frames = [
      ['idle', 0, false, 0, 'idle'],
      ['breathe', 1, false, 0.5, 'idle'],
      ['crouch', 0, false, 3, 'crouch'],
      ['jump', 0, false, -1, 'jump'],
      ['fall', 0, false, 1, 'fall'],
      ['hurt', 0, false, 0, 'hurt'],
      ['ko', 0, false, 0, 'ko'],
    ];

    for (const [name, variant, flip, squash, expression] of frames) {
      const key = `fighter_p${playerId}_${name}`;
      this.bake(key, size, size, (ctx, w, h) => {
        this._paintFighter(ctx, w, h, accentColor, expression, {
          squash,
          variant,
          flip,
          scale: 1,
        });
      });
    }
    // White-fill flash (used with setTintMode(FILL) as a backup path).
    this.bake(`fighter_p${playerId}_flash`, size, size, (ctx, w, h) => {
      chamferPath(ctx, 3, 3, w - 6, h - 6, 7);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
    });
    return `fighter_p${playerId}_idle`;
  }

  _paintFighter(ctx, w, h, accent, expression, { squash = 0, scale = 1 } = {}) {
    const inset = 3 + squash * 0.2;
    const bw = (w - inset * 2) * scale;
    const bh = (h - inset * 2) * scale;
    const x = (w - bw) / 2;
    const y = (h - bh) / 2 + squash;
    const radius = 7;

    // Soft contact shadow clamped inside the frame (a separate ground shadow is
    // drawn in world space; this is a rim to seat the body).
    ctx.save();
    // Base body: vertical gradient from lit top to shaded bottom.
    const bodyGrad = ctx.createLinearGradient(x, y, x, y + bh);
    bodyGrad.addColorStop(0, shade(accent, 0.16));
    bodyGrad.addColorStop(0.42, hex(accent));
    bodyGrad.addColorStop(0.8, shade(accent, -0.12));
    bodyGrad.addColorStop(1, shade(accent, -0.24));
    chamferPath(ctx, x, y, bw, bh, radius);
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // Outer contour.
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(10,20,24,0.85)';
    ctx.stroke();

    // Bevel light along the top/left chamfer.
    ctx.save();
    chamferPath(ctx, x, y, bw, bh, radius);
    ctx.clip();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.beginPath();
    ctx.moveTo(x + radius, y + 1.5);
    ctx.lineTo(x + bw - radius, y + 1.5);
    ctx.moveTo(x + 1.5, y + radius);
    ctx.lineTo(x + 1.5, y + bh - radius);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.moveTo(x + radius, y + bh - 1.5);
    ctx.lineTo(x + bw - radius, y + bh - 1.5);
    ctx.moveTo(x + bw - 1.5, y + radius);
    ctx.lineTo(x + bw - 1.5, y + bh - radius);
    ctx.stroke();

    // Subtle inner panel line — industrial armour plate.
    ctx.strokeStyle = 'rgba(8,18,22,0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 6, y + bh * 0.62);
    ctx.lineTo(x + bw - 6, y + bh * 0.62);
    ctx.stroke();

    // Faint top highlight wash.
    const wash = ctx.createLinearGradient(x, y, x + bw * 0.7, y + bh * 0.5);
    wash.addColorStop(0, 'rgba(255,255,255,0.14)');
    wash.addColorStop(0.6, 'rgba(255,255,255,0)');
    ctx.fillStyle = wash;
    ctx.fillRect(x, y, bw, bh);
    ctx.restore();

    // Eyes — matte black 4x4 squares in the upper third.
    const eyeY = y + bh * 0.33;
    const eyeGap = bw * 0.19;
    const eyeSize = 4;
    const cx = x + bw / 2;
    const makeEye = (ex, shape) => {
      ctx.fillStyle = 'rgba(6,10,12,0.94)';
      if (shape === 'x') {
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = 'rgba(6,10,12,0.94)';
        ctx.beginPath();
        ctx.moveTo(ex - 4, eyeY - 4);
        ctx.lineTo(ex + 4, eyeY + 4);
        ctx.moveTo(ex + 4, eyeY - 4);
        ctx.lineTo(ex - 4, eyeY + 4);
        ctx.stroke();
      } else if (shape === 'narrow') {
        ctx.fillRect(ex - eyeSize / 2, eyeY - 1, eyeSize + 1, 2.4);
      } else {
        ctx.fillRect(ex - eyeSize / 2, eyeY - eyeSize / 2, eyeSize, eyeSize);
        // Tiny specular glint.
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.fillRect(ex - eyeSize / 2 + 0.8, eyeY - eyeSize / 2 + 0.8, 1.2, 1.2);
      }
    };

    if (expression === 'ko') {
      makeEye(cx - eyeGap, 'x');
      makeEye(cx + eyeGap, 'x');
    } else if (expression === 'hurt') {
      ctx.fillStyle = 'rgba(6,10,12,0.94)';
      ctx.fillRect(cx - eyeGap - 4, eyeY - 1, 8, 2);
      ctx.fillRect(cx + eyeGap - 4, eyeY - 1, 8, 2);
    } else {
      makeEye(cx - eyeGap, 'square');
      makeEye(cx + eyeGap, 'square');
    }

    // Mouth seam — a thin horizontal cut for a stoic industrial face.
    if (expression !== 'ko') {
      ctx.fillStyle = 'rgba(6,10,12,0.35)';
      ctx.fillRect(cx - bw * 0.14, y + bh * 0.62, bw * 0.28, 1.6);
    }

    // Chest accent bar.
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(x + bw * 0.2, y + bh * 0.74, bw * 0.6, 2);

    // Rivets on the corners.
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    for (const [rx, ry] of [
      [x + radius * 0.9, y + bh * 0.5],
      [x + bw - radius * 0.9, y + bh * 0.5],
      [x + bw * 0.5, y + bh - radius * 0.9],
    ]) {
      ctx.beginPath();
      ctx.arc(rx, ry, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * 52x52 weapon-agnostic held-arm block. The weapon sprite is drawn on top.
   * Kept separate so the arm can follow aim angle without distorting the body.
   */
  bakeArm(key = 'fighter_arm') {
    return this.bake(key, 26, 16, (ctx, w, h) => {
      roundRectPath(ctx, 1, 4, w - 2, h - 8, 5);
      const g = ctx.createLinearGradient(0, 4, 0, h - 4);
      g.addColorStop(0, 'rgba(228,238,240,0.9)');
      g.addColorStop(1, 'rgba(120,140,148,0.9)');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = 'rgba(10,20,24,0.7)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });
  }

  /** Soft elliptical ground shadow for fighters/props. */
  bakeShadow(key = 'shadow_ellipse') {
    return this.bake(key, 96, 40, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(6,18,20,0.5)');
      g.addColorStop(0.55, 'rgba(6,18,20,0.28)');
      g.addColorStop(1, 'rgba(6,18,20,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  /* ================================================================ */
  /*  MATERIAL BLOCKS                                                 */
  /* ================================================================ */

  /** 58x58 wooden plank block, chamfered with a visible grain and bevel. */
  bakeWoodBlock(key = 'block_wood', variant = 0) {
    return this.bake(key, 58, 58, (ctx, w, h) => {
      const rng = createRng(0x33f0 + variant * 97);
      const inset = 1;
      chamferPath(ctx, inset, inset, w - inset * 2, h - inset * 2, 4);
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#c39058');
      g.addColorStop(0.4, '#a97b4b');
      g.addColorStop(1, '#7c5733');
      ctx.fillStyle = g;
      ctx.fill();

      ctx.save();
      chamferPath(ctx, inset, inset, w - inset * 2, h - inset * 2, 4);
      ctx.clip();

      // Plank seams: 3 horizontal boards.
      for (let i = 1; i < 3; i++) {
        const py = (h / 3) * i;
        ctx.fillStyle = 'rgba(74,48,26,0.55)';
        ctx.fillRect(0, py - 1, w, 2);
        ctx.fillStyle = 'rgba(255,222,180,0.12)';
        ctx.fillRect(0, py + 1, w, 1);
      }
      // Grain streaks.
      for (let i = 0; i < 22; i++) {
        const gy = rng() * h;
        const gx = rng() * w;
        const gl = 8 + rng() * 26;
        ctx.strokeStyle = `rgba(${rng() > 0.5 ? '60,38,20' : '214,168,118'},${0.08 + rng() * 0.12})`;
        ctx.lineWidth = 0.8 + rng() * 0.9;
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.quadraticCurveTo(gx + gl / 2, gy + (rng() - 0.5) * 3, gx + gl, gy);
        ctx.stroke();
      }
      // Knots.
      if (variant % 2 === 0) {
        const kx = 12 + rng() * 30;
        const ky = 12 + rng() * 30;
        ctx.strokeStyle = 'rgba(66,42,22,0.5)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(kx, ky, 4.4, 2.8, rng() * Math.PI, 0, Math.PI * 2);
        ctx.stroke();
      }
      // Nail heads.
      ctx.fillStyle = 'rgba(40,44,46,0.65)';
      ctx.beginPath();
      ctx.arc(8, 8, 1.6, 0, Math.PI * 2);
      ctx.arc(w - 8, h - 8, 1.6, 0, Math.PI * 2);
      ctx.fill();
      grain(ctx, 0, 0, w, h, rng, 0.5, 0.05);
      ctx.restore();

      bevel(ctx, inset, inset, w - inset * 2, h - inset * 2, 0.24, 0.34, 2.5);
      ctx.strokeStyle = 'rgba(34,20,10,0.55)';
      ctx.lineWidth = 1.5;
      chamferPath(ctx, inset, inset, w - inset * 2, h - inset * 2, 4);
      ctx.stroke();
    });
  }

  /** 58x58 translucent #6BA4CC ice block with crystallisation. */
  bakeIceBlock(key = 'block_ice', variant = 0) {
    return this.bake(key, 58, 58, (ctx, w, h) => {
      const rng = createRng(0x1ce0 + variant * 41);
      const inset = 1;
      chamferPath(ctx, inset, inset, w - inset * 2, h - inset * 2, 5);
      const g = ctx.createLinearGradient(0, 0, w * 0.7, h);
      g.addColorStop(0, 'rgba(213,240,252,0.94)');
      g.addColorStop(0.45, 'rgba(107,164,204,0.9)');
      g.addColorStop(1, 'rgba(64,120,160,0.94)');
      ctx.fillStyle = g;
      ctx.fill();

      ctx.save();
      chamferPath(ctx, inset, inset, w - inset * 2, h - inset * 2, 5);
      ctx.clip();

      // Internal fracture lines.
      for (let i = 0; i < 7; i++) {
        const sx = rng() * w;
        const sy = rng() * h;
        ctx.strokeStyle = `rgba(255,255,255,${0.18 + rng() * 0.25})`;
        ctx.lineWidth = 0.8 + rng() * 1.1;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + (rng() - 0.5) * 34, sy + (rng() - 0.5) * 34);
        ctx.stroke();
      }
      // Bubbles.
      for (let i = 0; i < 12; i++) {
        ctx.fillStyle = `rgba(255,255,255,${0.1 + rng() * 0.2})`;
        ctx.beginPath();
        ctx.arc(rng() * w, rng() * h, 0.8 + rng() * 2, 0, Math.PI * 2);
        ctx.fill();
      }
      // Specular streak.
      const spec = ctx.createLinearGradient(6, 0, 26, h);
      spec.addColorStop(0, 'rgba(255,255,255,0)');
      spec.addColorStop(0.45, 'rgba(255,255,255,0.32)');
      spec.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = spec;
      ctx.fillRect(4, 0, 20, h);
      ctx.restore();

      bevel(ctx, inset, inset, w - inset * 2, h - inset * 2, 0.36, 0.3, 2.5);
      ctx.strokeStyle = 'rgba(46,96,130,0.8)';
      ctx.lineWidth = 1.5;
      chamferPath(ctx, inset, inset, w - inset * 2, h - inset * 2, 5);
      ctx.stroke();
    });
  }

  bakeStoneBlock(key = 'block_stone', variant = 0) {
    return this.bake(key, 58, 58, (ctx, w, h) => {
      const rng = createRng(0x5701 + variant * 23);
      const inset = 1;
      chamferPath(ctx, inset, inset, w - inset * 2, h - inset * 2, 3);
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#a7b0b6');
      g.addColorStop(0.5, '#8b949a');
      g.addColorStop(1, '#5f686e');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.save();
      chamferPath(ctx, inset, inset, w - inset * 2, h - inset * 2, 3);
      ctx.clip();
      // Masonry joints.
      ctx.fillStyle = 'rgba(46,52,56,0.4)';
      ctx.fillRect(0, h * 0.5, w, 2);
      ctx.fillRect(w * 0.52, 0, 2, h * 0.5);
      ctx.fillRect(w * 0.28, h * 0.5, 2, h * 0.5);
      for (let i = 0; i < 40; i++) {
        const px = rng() * w;
        const py = rng() * h;
        const r = 0.6 + rng() * 2;
        ctx.fillStyle = rng() > 0.45 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.12)';
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
      grain(ctx, 0, 0, w, h, rng, 0.8, 0.05);
      ctx.restore();
      bevel(ctx, inset, inset, w - inset * 2, h - inset * 2, 0.26, 0.34, 3);
      ctx.strokeStyle = 'rgba(30,36,40,0.6)';
      ctx.lineWidth = 1.5;
      chamferPath(ctx, inset, inset, w - inset * 2, h - inset * 2, 3);
      ctx.stroke();
    });
  }

  bakeSteelPlank(key = 'block_steel', width = 58, height = 22) {
    return this.bake(key, width, height, (ctx, w, h) => {
      const rng = createRng(0x5742f);
      roundRectPath(ctx, 1, 1, w - 2, h - 2, 3);
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#8b979d');
      g.addColorStop(0.35, '#6d7b82');
      g.addColorStop(1, '#48545a');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = 'rgba(24,30,34,0.8)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // Cross-bracing.
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      for (let x = 10; x < w - 10; x += 22) {
        ctx.beginPath();
        ctx.moveTo(x, 3);
        ctx.lineTo(x + 10, h - 3);
        ctx.stroke();
      }
      // Rivets.
      for (let x = 7; x < w - 6; x += 18) {
        ctx.fillStyle = 'rgba(215,224,228,0.35)';
        ctx.beginPath();
        ctx.arc(x, h / 2, 1.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.beginPath();
        ctx.arc(x + 0.6, h / 2 + 0.6, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
      grain(ctx, 0, 0, w, h, rng, 0.4, 0.05);
    });
  }

  /** Wooden crate prop (64x64) with metal corner braces. */
  bakeCrate(key = 'prop_crate') {
    return this.bake(key, 64, 64, (ctx, w, h) => {
      const rng = createRng(0xc4a7e);
      roundRectPath(ctx, 2, 2, w - 4, h - 4, 3);
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#bd8b54');
      g.addColorStop(1, '#7e5835');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.save();
      roundRectPath(ctx, 2, 2, w - 4, h - 4, 3);
      ctx.clip();
      for (let i = 0; i < 6; i++) {
        ctx.fillStyle = i % 2 ? 'rgba(60,38,20,0.22)' : 'rgba(255,220,170,0.08)';
        ctx.fillRect(4 + i * 10, 4, 4, h - 8);
      }
      // Diagonal brace.
      ctx.strokeStyle = 'rgba(84,56,32,0.7)';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(6, h - 6);
      ctx.lineTo(w - 6, 6);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,220,170,0.14)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(6, h - 8);
      ctx.lineTo(w - 8, 6);
      ctx.stroke();
      grain(ctx, 0, 0, w, h, rng, 0.6, 0.06);
      ctx.restore();
      // Steel corner plates.
      ctx.fillStyle = 'rgba(64,74,80,0.85)';
      for (const [cx, cy] of [
        [3, 3],
        [w - 17, 3],
        [3, h - 17],
        [w - 17, h - 17],
      ]) {
        ctx.fillRect(cx, cy, 14, 14);
        ctx.fillStyle = 'rgba(190,204,210,0.35)';
        ctx.fillRect(cx + 1, cy + 1, 12, 2);
        ctx.fillStyle = 'rgba(64,74,80,0.85)';
      }
      bevel(ctx, 2, 2, w - 4, h - 4, 0.2, 0.32, 3);
      ctx.strokeStyle = 'rgba(40,26,14,0.7)';
      ctx.lineWidth = 2;
      roundRectPath(ctx, 2, 2, w - 4, h - 4, 3);
      ctx.stroke();
    });
  }

  /** 24x24 debris chunk used by DestructibleBlock shards. */
  /**
   * Boulder prop (64x64). Irregular silhouette so a rolling body reads as
   * rolling even before the sprite rotates.
   */
  bakeBoulder(key = 'prop_boulder') {
    return this.bake(key, 64, 64, (ctx, w, h) => {
      const rng = createRng(0xb0d1e);
      const cx = w / 2;
      const cy = h / 2;
      const r = 29;
      // Nine-sided irregular polygon, matching the Matter collider.
      const pts = [];
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2 - Math.PI / 2;
        const wobble = 0.86 + rng() * 0.2;
        pts.push([cx + Math.cos(a) * r * wobble, cy + Math.sin(a) * r * wobble]);
      }
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
      const g = ctx.createRadialGradient(cx - 9, cy - 11, 4, cx, cy, r);
      g.addColorStop(0, '#9aa4a9');
      g.addColorStop(0.55, '#767f84');
      g.addColorStop(1, '#4c5357');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = 'rgba(28,33,36,0.8)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.save();
      ctx.clip();
      // Cracks and mineral speckle.
      ctx.strokeStyle = 'rgba(36,42,45,0.55)';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        let px = 12 + rng() * 40;
        let py = 12 + rng() * 40;
        ctx.moveTo(px, py);
        for (let j = 0; j < 3; j++) {
          px += (rng() - 0.5) * 18;
          py += (rng() - 0.5) * 18;
          ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
      grain(ctx, 0, 0, w, h, rng, 0.8, 0.07);
      ctx.restore();
      // Lit top-left edge.
      ctx.strokeStyle = 'rgba(226,236,240,0.28)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pts[6][0], pts[6][1]);
      ctx.lineTo(pts[7][0], pts[7][1]);
      ctx.lineTo(pts[8][0], pts[8][1]);
      ctx.stroke();
    });
  }

  /** Piano prop (100x66). Upright cabinet with lid, keys and three legs. */
  bakePiano(key = 'prop_piano') {
    return this.bake(key, 100, 66, (ctx, w, h) => {
      const rng = createRng(0x91a20);
      // Legs.
      ctx.fillStyle = '#241f1c';
      for (const lx of [10, w - 16, w / 2 - 3]) {
        ctx.fillRect(lx, h - 14, 6, 13);
      }
      // Cabinet.
      const bodyY = 6;
      const bodyH = h - 20;
      roundRectPath(ctx, 3, bodyY, w - 6, bodyH, 4);
      const g = ctx.createLinearGradient(0, bodyY, 0, bodyY + bodyH);
      g.addColorStop(0, '#3c322d');
      g.addColorStop(0.5, '#241d19');
      g.addColorStop(1, '#15100e');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // Lid: a lit top slab.
      ctx.fillStyle = '#4a3c34';
      roundRectPath(ctx, 5, bodyY + 1, w - 10, 8, 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,235,205,0.16)';
      ctx.fillRect(6, bodyY + 2, w - 12, 2);
      // Key bed.
      const keyY = bodyY + bodyH - 18;
      ctx.fillStyle = '#e8e2d4';
      ctx.fillRect(10, keyY, w - 20, 12);
      ctx.fillStyle = '#151210';
      for (let i = 0; i < 15; i++) {
        const kx = 10 + i * ((w - 20) / 15);
        ctx.fillRect(kx, keyY, 1.2, 12);
        // Black keys on the classic 2-3 pattern.
        if (i % 7 !== 2 && i % 7 !== 6) {
          ctx.fillRect(kx + (w - 20) / 30, keyY, 3.4, 7);
        }
      }
      // Fallboard shadow.
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fillRect(10, keyY - 4, w - 20, 4);
      // Bench line + gold catch.
      ctx.fillStyle = 'rgba(198,160,84,0.7)';
      ctx.fillRect(w - 26, bodyY + bodyH - 30, 9, 3);
      grain(ctx, 0, 0, w, h, rng, 0.5, 0.05);
      bevel(ctx, 3, bodyY, w - 6, bodyH, 0.16, 0.4, 3);
    });
  }

  bakeDebris(key = 'debris_wood', tint = 0xa97b4b) {
    return this.bake(key, 24, 24, (ctx, w, h) => {
      const rng = createRng(0xd3b1 + tint);
      ctx.beginPath();
      ctx.moveTo(4, 2);
      ctx.lineTo(w - 3, 5);
      ctx.lineTo(w - 6, h - 3);
      ctx.lineTo(6, h - 5);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, shade(tint, 0.12));
      g.addColorStop(1, shade(tint, -0.18));
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
      grain(ctx, 0, 0, w, h, rng, 0.5, 0.1);
    });
  }

  /* ================================================================ */
  /*  WEAPONS                                                         */
  /* ================================================================ */

  /**
   * Snow block (58x58). Snow is the softest material in the game, so it reads
   * as a thick white cap over packed ice-blue base, not as grey stone.
   */
  bakeSnowBlock(key = 'block_snow', variant = 0) {
    return this.bake(key, 58, 58, (ctx, w, h) => {
      const rng = createRng(0x5b0a + variant * 31);
      const inset = 1;
      chamferPath(ctx, inset, inset, w - inset * 2, h - inset * 2, 3);
      // Packed base: pale blue.
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#dfe9ef');
      g.addColorStop(0.45, '#c2d3de');
      g.addColorStop(1, '#93a8b8');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.save();
      chamferPath(ctx, inset, inset, w - inset * 2, h - inset * 2, 3);
      ctx.clip();
      // Thick snow cap across the top third, with a soft scalloped edge.
      ctx.fillStyle = '#fbfdfe';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, h * 0.3);
      for (let i = 8; i >= 0; i--) {
        const px = (i / 8) * w;
        const py = h * 0.3 + Math.sin(i * 2.3 + variant) * 3 + rng() * 2;
        ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillRect(0, h * 0.3, w, 2);
      // Airy speckle below the cap.
      for (let i = 0; i < 26; i++) {
        const px = rng() * w;
        const py = h * 0.34 + rng() * h * 0.62;
        ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.35)' : 'rgba(96,124,145,0.18)';
        ctx.beginPath();
        ctx.arc(px, py, 0.8 + rng() * 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      // A few embedded glints.
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.fillRect(rng() * w, rng() * h, 1.5, 1.5);
      }
      ctx.restore();
      bevel(ctx, inset, inset, w - inset * 2, h - inset * 2, 0.3, 0.28, 3);
    });
  }

  bakeWeapon(key, painter) {
    return painter();
  }

  bakeHandgun(key = 'weapon_handgun') {
    return this.bake(key, 40, 22, (ctx, w, h) => {
      // Slide.
      roundRectPath(ctx, 2, 6, 28, 8, 1.5);
      const g = ctx.createLinearGradient(0, 5, 0, 15);
      g.addColorStop(0, '#9aa7ad');
      g.addColorStop(0.45, '#5b676d');
      g.addColorStop(1, '#333c41');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = 'rgba(14,20,24,0.9)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      // Barrel tip.
      ctx.fillStyle = '#242c30';
      ctx.fillRect(29, 8, 6, 4);
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(3, 7, 24, 1.2);
      // Grip.
      ctx.save();
      ctx.translate(11, 13);
      ctx.rotate(14 * DEG);
      roundRectPath(ctx, 0, 0, 8, 13, 2);
      ctx.fillStyle = '#3a3029';
      ctx.fill();
      ctx.strokeStyle = 'rgba(12,16,18,0.9)';
      ctx.stroke();
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(1.4, 3 + i * 2.4, 5, 0.8);
      }
      ctx.restore();
      // Trigger guard.
      ctx.strokeStyle = '#2a3236';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(21, 15, 4, 0.1, Math.PI - 0.2);
      ctx.stroke();
      // Front sight.
      ctx.fillStyle = '#c9d2d6';
      ctx.fillRect(26, 4.5, 2, 2);
    });
  }

  bakeSmg(key = 'weapon_smg') {
    return this.bake(key, 56, 26, (ctx, w, h) => {
      // Main receiver.
      roundRectPath(ctx, 2, 6, 40, 10, 2);
      const g = ctx.createLinearGradient(0, 5, 0, 17);
      g.addColorStop(0, '#8b989e');
      g.addColorStop(0.5, '#4f5b61');
      g.addColorStop(1, '#2b3337');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = 'rgba(12,18,22,0.9)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(3, 7, 37, 1.2);
      // Barrel shroud with vent slots.
      ctx.fillStyle = '#242c30';
      ctx.fillRect(41, 8, 12, 5);
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = 'rgba(255,255,255,0.1)';
        ctx.fillRect(42 + i * 3, 9, 1.6, 3);
      }
      // Curved magazine.
      ctx.save();
      ctx.translate(16, 15);
      ctx.rotate(10 * DEG);
      roundRectPath(ctx, 0, 0, 7, 11, 2);
      ctx.fillStyle = '#333b3f';
      ctx.fill();
      ctx.strokeStyle = 'rgba(10,14,17,0.9)';
      ctx.stroke();
      ctx.restore();
      // Grip + stock.
      ctx.fillStyle = '#3a3029';
      ctx.fillRect(7, 15, 7, 10);
      ctx.fillStyle = '#2f373b';
      ctx.fillRect(1, 7, 4, 8);
      ctx.strokeStyle = 'rgba(255,255,255,0.1)';
      ctx.strokeRect(1, 7, 4, 8);
      // Top sight rail.
      ctx.fillStyle = '#20272b';
      ctx.fillRect(6, 3.5, 22, 2.5);
      ctx.fillStyle = '#c9d2d6';
      ctx.fillRect(24, 2, 2, 2);
      ctx.fillRect(8, 2, 2, 2);
    });
  }

  bakeRocket(key = 'weapon_rocket') {
    return this.bake(key, 68, 30, (ctx, w, h) => {
      // Tube.
      roundRectPath(ctx, 2, 7, 54, 15, 4);
      const g = ctx.createLinearGradient(0, 6, 0, 23);
      g.addColorStop(0, '#7d8a90');
      g.addColorStop(0.42, '#4c585e');
      g.addColorStop(1, '#262e32');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = 'rgba(10,16,20,0.9)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      // Ribbed bands.
      for (const bx of [14, 30, 44]) {
        ctx.fillStyle = 'rgba(16,22,26,0.65)';
        ctx.fillRect(bx, 7, 4, 15);
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(bx + 1, 8, 1, 13);
      }
      // Warhead cone.
      ctx.beginPath();
      ctx.moveTo(56, 9);
      ctx.lineTo(66, 14.5);
      ctx.lineTo(56, 20);
      ctx.closePath();
      const cg = ctx.createLinearGradient(56, 9, 66, 20);
      cg.addColorStop(0, '#c0503f');
      cg.addColorStop(1, '#7a2d23');
      ctx.fillStyle = cg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(10,16,20,0.85)';
      ctx.stroke();
      // Exhaust bell.
      ctx.fillStyle = '#1c2327';
      ctx.fillRect(0, 9, 4, 11);
      ctx.fillStyle = 'rgba(255,190,120,0.18)';
      ctx.fillRect(0, 12, 3, 5);
      // Grip + trigger.
      ctx.fillStyle = '#3a3029';
      ctx.fillRect(16, 21, 8, 9);
      ctx.strokeStyle = '#2a3236';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(27, 23, 3.4, 0.2, Math.PI - 0.1);
      ctx.stroke();
      // Sight.
      ctx.fillStyle = '#20272b';
      ctx.fillRect(24, 3.5, 18, 3);
      ctx.fillStyle = '#cfd8dc';
      ctx.fillRect(40, 2, 2, 2.4);
    });
  }

  /* ================================================================ */
  /*  PROJECTILES                                                     */
  /* ================================================================ */

  /* ------------------------------------------------------------------ */
  /*  Chunk 3: silhouettes for the nine new weapons                      */
  /* ------------------------------------------------------------------ */

  /**
   * Each silhouette is built from a small primitive table so nine weapons do
   * not need nine hand-written painters. The shape reads at 46x22 in the HUD,
   * which is the only place it is used.
   */
  bakeWeaponSilhouette(key, parts, accent = 'rgba(232,241,241,0.92)') {
    return this.bake(key, 48, 24, (ctx) => {
      ctx.fillStyle = accent;
      for (const part of parts) {
        if (part.t === 'r') {
          ctx.fillRect(part.x, part.y, part.w, part.h);
        } else if (part.t === 'c') {
          ctx.beginPath();
          ctx.ellipse(part.x, part.y, part.rx, part.ry, 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (part.t === 'l') {
          ctx.beginPath();
          ctx.moveTo(part.p[0], part.p[1]);
          for (let i = 2; i < part.p.length; i += 2) ctx.lineTo(part.p[i], part.p[i + 1]);
          ctx.closePath();
          ctx.fill();
        } else if (part.t === 's') {
          ctx.strokeStyle = accent;
          ctx.lineWidth = part.w ?? 2;
          ctx.beginPath();
          ctx.moveTo(part.p[0], part.p[1]);
          for (let i = 2; i < part.p.length; i += 2) ctx.lineTo(part.p[i], part.p[i + 1]);
          ctx.stroke();
        }
      }
    });
  }

  bakeChunk3Weapons() {
    // SNIPER: long barrel, thin stock, scope block.
    this.bakeWeaponSilhouette('weapon_sniper', [
      { t: 'r', x: 4, y: 11, w: 40, h: 3 },
      { t: 'r', x: 6, y: 13, w: 12, h: 6 },
      { t: 'l', p: [2, 22, 10, 13, 12, 13, 6, 22] },
      { t: 'r', x: 20, y: 6, w: 12, h: 3 },
      { t: 'r', x: 23, y: 9, w: 6, h: 2 },
    ]);
    // LASER: finned emitter with a glowing aperture.
    this.bakeWeaponSilhouette('weapon_laser', [
      { t: 'r', x: 8, y: 9, w: 30, h: 7 },
      { t: 'r', x: 12, y: 5, w: 4, h: 15 },
      { t: 'r', x: 20, y: 5, w: 4, h: 15 },
      { t: 'r', x: 36, y: 10, w: 8, h: 5 },
      { t: 'c', x: 44, y: 12.5, rx: 3, ry: 3.4 },
      { t: 'l', p: [2, 20, 10, 12, 14, 12, 8, 20] },
    ]);
    // STAFF: a long rod with a crystal at the tip.
    this.bakeWeaponSilhouette('weapon_staff', [
      { t: 'r', x: 4, y: 11, w: 34, h: 2 },
      { t: 'l', p: [38, 5, 44, 12, 38, 19, 34, 12] },
      { t: 'r', x: 6, y: 13, w: 3, h: 5 },
    ]);
    // FLAMETHROWER: tank, hose, wide nozzle.
    this.bakeWeaponSilhouette('weapon_flame', [
      { t: 'c', x: 12, y: 12, rx: 7, ry: 8 },
      { t: 'r', x: 18, y: 11, w: 20, h: 3 },
      { t: 'l', p: [36, 8, 46, 12, 36, 16] },
      { t: 's', p: [14, 5, 20, 3, 26, 6], w: 2 },
    ]);
    // PLASMA: three orbiting orbs on a ring launcher.
    this.bakeWeaponSilhouette('weapon_plasma', [
      { t: 'c', x: 22, y: 12, rx: 9, ry: 9 },
      { t: 'c', x: 22, y: 12, rx: 4, ry: 4 },
      { t: 'c', x: 40, y: 12, rx: 3.2, ry: 3.2 },
      { t: 'c', x: 8, y: 6, rx: 2.4, ry: 2.4 },
    ]);
    // CAGE: a barrel that fires a lattice.
    this.bakeWeaponSilhouette('weapon_cage', [
      { t: 'r', x: 6, y: 10, w: 24, h: 6 },
      { t: 'r', x: 30, y: 8, w: 6, h: 10 },
      { t: 'r', x: 36, y: 6, w: 2, h: 14 },
      { t: 'r', x: 40, y: 6, w: 2, h: 14 },
      { t: 'r', x: 8, y: 16, w: 10, h: 6 },
    ]);
    // JET ARROW: a dart with fins and a burner.
    this.bakeWeaponSilhouette('weapon_jet', [
      { t: 'l', p: [4, 8, 34, 12, 4, 16, 10, 12] },
      { t: 'l', p: [34, 12, 26, 7, 26, 17] },
      { t: 'r', x: 4, y: 10, w: 6, h: 4 },
      { t: 'c', x: 2, y: 12, rx: 2.4, ry: 2.8 },
    ]);
    // PIANO and BOULDER launchers: a cradle holding the payload.
    this.bakeWeaponSilhouette('weapon_piano', [
      { t: 'r', x: 6, y: 12, w: 30, h: 3 },
      { t: 'r', x: 10, y: 4, w: 20, h: 8 },
      { t: 'r', x: 12, y: 16, w: 3, h: 6 },
      { t: 'r', x: 30, y: 16, w: 3, h: 6 },
      { t: 'r', x: 34, y: 9, w: 8, h: 3 },
    ]);
    this.bakeWeaponSilhouette('weapon_boulder', [
      { t: 'r', x: 4, y: 13, w: 28, h: 3 },
      { t: 'c', x: 22, y: 9, rx: 9, ry: 8 },
      { t: 'r', x: 6, y: 16, w: 3, h: 6 },
      { t: 'r', x: 26, y: 16, w: 3, h: 6 },
      { t: 'r', x: 32, y: 11, w: 9, h: 3 },
    ]);
    return this;
  }

  bakeProjectiles() {
    // Plasma orb: bright core, soft rim.
    this.bake('proj_plasma', 26, 26, (ctx) => {
      const g = ctx.createRadialGradient(13, 13, 1, 13, 13, 12);
      g.addColorStop(0, 'rgba(240,255,200,1)');
      g.addColorStop(0.45, 'rgba(182,242,60,0.95)');
      g.addColorStop(1, 'rgba(120,200,40,0.05)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(13, 13, 12, 0, Math.PI * 2);
      ctx.fill();
    });
    // Cage shell: a wooden lattice ball.
    this.bake('proj_cage', 22, 22, (ctx) => {
      ctx.strokeStyle = 'rgba(210,160,105,0.95)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(11, 11, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(3, 11); ctx.lineTo(19, 11);
      ctx.moveTo(11, 3); ctx.lineTo(11, 19);
      ctx.stroke();
    });
    return this;
  }

  bakeBullet(key = 'proj_bullet') {
    return this.bake(key, 22, 8, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#fff3c4');
      g.addColorStop(0.5, '#e8b64a');
      g.addColorStop(1, '#9a6a1c');
      roundRectPath(ctx, 3, 1.5, w - 5, h - 3, 3);
      ctx.fillStyle = g;
      ctx.fill();
      // Hot core.
      ctx.fillStyle = 'rgba(255,255,240,0.9)';
      ctx.beginPath();
      ctx.ellipse(w - 5, h / 2, 2.6, 1.6, 0, 0, Math.PI * 2);
      ctx.fill();
      // Motion streak.
      const streak = ctx.createLinearGradient(0, 0, 10, 0);
      streak.addColorStop(0, 'rgba(255,220,140,0)');
      streak.addColorStop(1, 'rgba(255,220,140,0.55)');
      ctx.fillStyle = streak;
      ctx.fillRect(0, h / 2 - 1, 8, 2);
    });
  }

  bakeRocketProjectile(key = 'proj_rocket') {
    return this.bake(key, 34, 14, (ctx, w, h) => {
      // Body.
      roundRectPath(ctx, 4, 3, 22, 8, 3);
      const g = ctx.createLinearGradient(0, 2, 0, 12);
      g.addColorStop(0, '#9aa7ad');
      g.addColorStop(1, '#414b50');
      ctx.fillStyle = g;
      ctx.fill();
      // Nose.
      ctx.beginPath();
      ctx.moveTo(26, 3);
      ctx.lineTo(32, 7);
      ctx.lineTo(26, 11);
      ctx.closePath();
      ctx.fillStyle = '#c0503f';
      ctx.fill();
      // Fins.
      ctx.fillStyle = '#2a3236';
      ctx.beginPath();
      ctx.moveTo(5, 3);
      ctx.lineTo(2, 0);
      ctx.lineTo(8, 3);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(5, 11);
      ctx.lineTo(2, 14);
      ctx.lineTo(8, 11);
      ctx.closePath();
      ctx.fill();
      // Exhaust flare.
      const ex = ctx.createRadialGradient(5, 7, 0, 4, 7, 6);
      ex.addColorStop(0, 'rgba(255,240,180,0.95)');
      ex.addColorStop(0.5, 'rgba(255,150,60,0.6)');
      ex.addColorStop(1, 'rgba(255,150,60,0)');
      ctx.fillStyle = ex;
      ctx.fillRect(0, 1, 10, 12);
    });
  }

  /* ================================================================ */
  /*  FX + HUD PARTS                                                  */
  /* ================================================================ */

  bakeSpark(key = 'fx_spark') {
    return this.bake(key, 8, 8, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.45, 'rgba(255,224,160,0.8)');
      g.addColorStop(1, 'rgba(255,160,60,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
  }

  bakeSmoke(key = 'fx_smoke') {
    return this.bake(key, 48, 48, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(190,198,200,0.5)');
      g.addColorStop(0.6, 'rgba(140,150,154,0.22)');
      g.addColorStop(1, 'rgba(120,130,134,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
  }

  bakeExplosionRing(key = 'fx_ring') {
    return this.bake(key, 128, 128, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 20, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,244,210,0)');
      g.addColorStop(0.62, 'rgba(255,196,120,0.35)');
      g.addColorStop(0.82, 'rgba(255,140,70,0.5)');
      g.addColorStop(1, 'rgba(255,110,60,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
  }

  bakeMuzzle(key = 'fx_muzzle') {
    return this.bake(key, 32, 24, (ctx, w, h) => {
      ctx.translate(0, h / 2);
      const g = ctx.createRadialGradient(2, 0, 0, 6, 0, 20);
      g.addColorStop(0, 'rgba(255,250,220,0.98)');
      g.addColorStop(0.4, 'rgba(255,205,110,0.75)');
      g.addColorStop(1, 'rgba(255,150,50,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, -6);
      ctx.lineTo(20, -1);
      ctx.lineTo(26, 0);
      ctx.lineTo(20, 1);
      ctx.lineTo(0, 6);
      ctx.closePath();
      ctx.fill();
    });
  }

  /** 22x22 icon set for HUD utility buttons. */
  bakeIcons() {
    const icons = {
      icon_mute: (ctx, s) => {
        ctx.fillStyle = 'rgba(220,236,235,0.9)';
        ctx.beginPath();
        ctx.moveTo(5, 9);
        ctx.lineTo(9, 9);
        ctx.lineTo(14, 5);
        ctx.lineTo(14, s - 5);
        ctx.lineTo(9, s - 9);
        ctx.lineTo(5, s - 9);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(220,236,235,0.9)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(16, 8);
        ctx.lineTo(21, 14);
        ctx.moveTo(21, 8);
        ctx.lineTo(16, 14);
        ctx.stroke();
      },
      icon_sound: (ctx, s) => {
        ctx.fillStyle = 'rgba(220,236,235,0.9)';
        ctx.beginPath();
        ctx.moveTo(5, 9);
        ctx.lineTo(9, 9);
        ctx.lineTo(14, 5);
        ctx.lineTo(14, s - 5);
        ctx.lineTo(9, s - 9);
        ctx.lineTo(5, s - 9);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(220,236,235,0.9)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(14, s / 2, 4, -0.8, 0.8);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(14, s / 2, 7, -0.7, 0.7);
        ctx.stroke();
      },
      icon_pause: (ctx, s) => {
        ctx.fillStyle = 'rgba(220,236,235,0.9)';
        ctx.fillRect(6, 5, 3.4, s - 10);
        ctx.fillRect(s - 9.4, 5, 3.4, s - 10);
      },
      icon_crown: (ctx, s) => {
        ctx.fillStyle = 'rgba(216,176,90,0.95)';
        ctx.beginPath();
        ctx.moveTo(4, s - 6);
        ctx.lineTo(6, 6);
        ctx.lineTo(11, 12);
        ctx.lineTo(16, 6);
        ctx.lineTo(18, s - 6);
        ctx.closePath();
        ctx.fill();
      },
    };
    for (const [key, painter] of Object.entries(icons)) {
      this.bake(key, 22, 22, (ctx, w, h) => painter(ctx, w));
    }
  }

  /** 1x1 white pixel — fastest tintable primitive for bars/plates. */
  bakePrimitives() {
    this.bake('px_white', 4, 4, (ctx, w, h) => {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
    });
    this.bake('px_soft', 64, 64, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    this.bake('px_glow', 96, 96, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,0.55)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.16)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    this.bakePickupCapsule();
  }

  /**
   * Pickup capsule: a matte olive-steel shell with a brass band and a small
   * dark window, so it reads as salvaged hardware rather than a glowing orb.
   */
  bakePickupCapsule(key = 'pickup_capsule') {
    return this.bake(key, 40, 40, (ctx, w, h) => {
      const cx = w / 2;
      const cy = h / 2;
      const r = 15;
      ctx.clearRect(0, 0, w, h);

      // Cast shadow underneath.
      ctx.fillStyle = 'rgba(9,14,16,0.34)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + r - 1, r * 0.78, r * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();

      // Shell.
      const shell = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
      shell.addColorStop(0, '#8FA88C');
      shell.addColorStop(0.45, '#6E8570');
      shell.addColorStop(1, '#43524A');
      ctx.fillStyle = shell;
      ctx.beginPath();
      ctx.ellipse(cx, cy, r, r * 1.08, 0, 0, Math.PI * 2);
      ctx.fill();

      // Rim light along the upper-left.
      ctx.strokeStyle = 'rgba(226,240,222,0.55)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(cx, cy, r - 0.8, r * 1.08 - 0.8, 0, Math.PI * 0.78, Math.PI * 1.62);
      ctx.stroke();

      // Brass band.
      ctx.fillStyle = '#C8A063';
      ctx.fillRect(cx - r, cy - 3, r * 2, 6);
      ctx.fillStyle = 'rgba(60,44,20,0.35)';
      ctx.fillRect(cx - r, cy + 1.4, r * 2, 1.4);

      // Dark window slot.
      ctx.fillStyle = '#1C2724';
      ctx.fillRect(cx - 7, cy - 8.5, 14, 5);
      ctx.fillStyle = 'rgba(143,227,216,0.85)';
      ctx.fillRect(cx - 6, cy - 7.6, 12, 3.2);

      // Bolts.
      ctx.fillStyle = '#2C3833';
      for (const dy of [-10, 10]) {
        ctx.beginPath();
        ctx.arc(cx, cy + dy, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  /** Menu / results backdrop — wide arena deck painting used behind the UI. */
  bakeMenuBackdrop(key = 'menu_backdrop') {
    return this.bake(key, WORLD.WIDTH, WORLD.HEIGHT, (ctx, w, h) => {
      const sky = this.textures.exists('sky') ? this.textures.get('sky').getSourceImage() : null;
      if (sky) ctx.drawImage(sky, 0, 0, w, h);
      else {
        ctx.fillStyle = '#3B9A93';
        ctx.fillRect(0, 0, w, h);
      }
      const near = this.textures.exists('skyline') ? this.textures.get('skyline').getSourceImage() : null;
      if (near) {
        ctx.globalAlpha = 0.85;
        ctx.drawImage(near, 0, h - 380, w, 380);
        ctx.globalAlpha = 1;
      }
      // Foreground deck.
      const deckY = h - 128;
      const deck = ctx.createLinearGradient(0, deckY, 0, h);
      deck.addColorStop(0, 'rgba(44,58,62,0.9)');
      deck.addColorStop(1, 'rgba(20,28,31,0.95)');
      ctx.fillStyle = deck;
      ctx.fillRect(0, deckY, w, 128);
      // Plank lines.
      for (let x = -40; x < w; x += 74) {
        ctx.strokeStyle = 'rgba(255,255,255,0.05)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, deckY);
        ctx.lineTo(x + 40, h);
        ctx.stroke();
      }
      // Brass rail.
      ctx.fillStyle = 'rgba(216,176,90,0.24)';
      ctx.fillRect(0, deckY - 4, w, 4);
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fillRect(0, deckY, w, 3);
    });
  }

  /**
   * Full batched bake. Called once from PreloadScene with a small progress
   * callback so the loading bar advances honestly.
   */
  bakeAll(onStep = () => {}) {
    const tasks = [
      ['sky', () => this.bakeSky('sky')],
      ['skyline', () => this.bakeSkyline('skyline', { near: true })],
      ['skyline_far', () => this.bakeSkyline('skyline_far', { near: false })],
      ['mist', () => this.bakeMist()],
      ['vignette', () => this.bakeVignette()],
      ['fighters', () => {
        this.bakeFighterSheet(1, PALETTE.P1);
        this.bakeFighterSheet(2, PALETTE.P2);
      }],
      ['figher_extras', () => {
        this.bakeArm();
        this.bakeShadow();
      }],
      ['blocks', () => {
        this.bakeWoodBlock('block_wood', 0);
        this.bakeWoodBlock('block_wood2', 1);
        this.bakeIceBlock('block_ice', 0);
        this.bakeIceBlock('block_ice2', 1);
        this.bakeStoneBlock('block_stone', 0);
        this.bakeSnowBlock('block_snow', 0);
        this.bakeSteelPlank('block_steel');
        this.bakeCrate();
        this.bakeBoulder();
        this.bakePiano();
        this.bakeDebris('debris_wood', 0xa97b4b);
        this.bakeDebris('debris_ice', 0x9fd0e4);
        this.bakeDebris('debris_stone', 0x8b949a);
      }],
      ['weapons', () => {
        this.bakeHandgun();
        this.bakeSmg();
        this.bakeRocket();
        this.bakeBullet();
        this.bakeRocketProjectile();
        this.bakeChunk3Weapons();
        this.bakeProjectiles();
      }],
      ['fx', () => {
        this.bakeSpark();
        this.bakeSmoke();
        this.bakeExplosionRing();
        this.bakeMuzzle();
        this.bakePrimitives();
        this.bakeIcons();
      }],
      ['backdrop', () => this.bakeMenuBackdrop()],
    ];

    const total = tasks.length;
    tasks.forEach(([, run], i) => {
      run();
      onStep((i + 1) / total, tasks[i][0]);
    });
  }
}
