import { COLLISION } from '../config/physicsConfig.js';

/**
 * Collision helpers. Matter emits repeated contacts for a single resting
 * collision; these helpers give managers a consistent way to identify pairs and
 * dedupe damage regardless of which body Matter reports first.
 */

/** Combine category flags into a mask integer. */
export const buildMask = (...categories) => categories.reduce((acc, c) => acc | c, 0);

/** Stable, order-independent key for a contact pair. */
export const pairKey = (a, b) => {
  const ida = typeof a === 'object' ? a.id : a;
  const idb = typeof b === 'object' ? b.id : b;
  return ida < idb ? `${ida}:${idb}` : `${idb}:${ida}`;
};

/**
 * Map a raw Matter body (or a GameObject with .body) to the owner game object
 * registered in `body.gameObject`. Also tolerates wrapped bodies.
 */
export const bodyToGameObject = (body) => {
  if (!body) return null;
  if (body.gameObject) return body.gameObject;
  if (body.parent && body.parent.gameObject) return body.parent.gameObject;
  return null;
};

/** Resolve a Phaser.Matter game object's tuning label. */
export const bodyLabel = (body) => (body && body.label) || '';

export const isCategory = (body, category) => {
  const filter = body?.collisionFilter;
  return !!filter && (filter.category & category) === category;
};

export const isFighterBody = (body) => isCategory(body, COLLISION.FIGHTER);
export const isTerrainBody = (body) => isCategory(body, COLLISION.TERRAIN);
export const isBlockBody = (body) => isCategory(body, COLLISION.BLOCK);
export const isProjectileBody = (body) => isCategory(body, COLLISION.PROJECTILE);
export const isPropBody = (body) => isCategory(body, COLLISION.PROP);

/**
 * Simplified surface normal of a contact, pointing from A towards B.
 * Uses the pair's collision normal when available, otherwise derives from body
 * centres (robust on high-speed bullets where the normal can be noisy).
 */
export const contactNormal = (pair) => {
  if (pair?.collision?.normal) {
    return { x: pair.collision.normal.x, y: pair.collision.normal.y };
  }
  const a = pair?.bodyA?.position;
  const b = pair?.bodyB?.position;
  if (!a || !b) return { x: 0, y: -1 };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
};

/** Approximate contact point (midpoint of the two closest supports). */
export const contactPoint = (pair) => {
  const supports = pair?.collision?.supports;
  if (supports && supports.length) {
    let x = 0;
    let y = 0;
    for (const s of supports) {
      x += s.x;
      y += s.y;
    }
    return { x: x / supports.length, y: y / supports.length };
  }
  const a = pair?.bodyA?.position;
  const b = pair?.bodyB?.position;
  if (!a || !b) return { x: 0, y: 0 };
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};

/** Relative speed between two bodies along X (used for knockback scaling). */
export const relativeSpeed = (bodyA, bodyB) => {
  if (!bodyA || !bodyB) return 0;
  const av = bodyA.velocity || { x: 0, y: 0 };
  const bv = bodyB.velocity || { x: 0, y: 0 };
  return Math.hypot(av.x - bv.x, av.y - bv.y);
};

/** Rect overlap test for two axis-aligned boxes described by centres. */
export const aabbOverlap = (ax, ay, aw, ah, bx, by, bw, bh) =>
  Math.abs(ax - bx) * 2 < aw + bw && Math.abs(ay - by) * 2 < ah + bh;
