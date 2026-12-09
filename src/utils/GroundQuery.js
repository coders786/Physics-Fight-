import { MATERIALS, DEFAULT_MATERIAL } from '../config/physicsConfig.js';

/**
 * GROUND SURFACE QUERY — what is the fighter standing on, and how slippery is it?
 *
 * Spec 2.4: "The fighter reads the material of the body under its foot sensor
 * every step." That single read drives run acceleration, stopping distance and
 * top speed, which is how wood / ice / snow / stone feel different without a
 * single branch in the movement code.
 *
 * The query also returns the surface angle, so slope acceleration
 * (`gravity * sin(angle)`) and ground-normal validation (a wall is not ground)
 * live in one place.
 */

/**
 * @typedef {object} GroundInfo
 * @property {boolean} grounded
 * @property {any|null} body        the body being stood on
 * @property {string} material      material key ('wood', 'ice', ...)
 * @property {object} profile       MATERIALS entry
 * @property {number} angle         surface angle in radians (0 = flat)
 * @property {number} normalX
 * @property {number} normalY      points up (negative Y in screen space)
 * @property {number} slopeAccel   downhill acceleration px/step^2 (signed on x)
 * @property {boolean} dynamic      true when standing on a crate / plank / piano
 */

const GROUND_NORMAL_DEG = 50;
const COS_MAX_SLOPE = Math.cos((GROUND_NORMAL_DEG * Math.PI) / 180);

/**
 * Horizontal speed allowed to count as "on top of" a surface rather than being
 * pushed into its side. Prevents a fighter hugging a wall from reading grounded.
 */
const MAX_STANDING_ANGLE = (GROUND_NORMAL_DEG * Math.PI) / 180;

/**
 * Resolve the material profile for a Matter body.
 * Bodies are tagged `ffMaterial` at creation; untagged terrain defaults to wood.
 */
export function materialOf(body) {
  const key = body?.ffMaterial ?? DEFAULT_MATERIAL;
  return MATERIALS[key] ?? MATERIALS[DEFAULT_MATERIAL];
}

/** Material key for a body, for HUD and audio. */
export function materialKeyOf(body) {
  return body?.ffMaterial ?? DEFAULT_MATERIAL;
}

/**
 * Probe downwards with a thin sensor ray and classify the surface.
 *
 * @param {Phaser.Scene} scene
 * @param {object} physics   PhysicsManager (provides `query`)
 * @param {object} body      the fighter body
 * @param {Array}  candidates bodies worth testing (terrain + heavy props)
 * @param {object} opts      { halfWidth, halfHeight, probe }
 * @returns {GroundInfo}
 */
export function queryGround(scene, physics, body, candidates, opts = {}) {
  const empty = {
    grounded: false,
    body: null,
    material: DEFAULT_MATERIAL,
    profile: MATERIALS[DEFAULT_MATERIAL],
    angle: 0,
    normalX: 0,
    normalY: -1,
    slopeAccel: 0,
    dynamic: false,
  };
  if (!body || !candidates?.length) return empty;
  const query = physics?.query;
  if (!query?.ray) return empty;

  const halfW = opts.halfWidth ?? 26;
  const halfH = opts.halfHeight ?? 26;
  const probe = opts.probe ?? 6;

  /**
   * Sample three points across the feet, CENTRE FIRST.
   *
   * The centre sample decides the material whenever it hits: adjacent floor
   * bands of identical height would otherwise tie, and a fighter standing 13px
   * onto stone would read the neighbouring snow band. The edge samples exist to
   * catch narrow ledges and to stop a seam swallowing a fighter, not to choose
   * between two equally close surfaces.
   */
  const offsets = [0, -halfW * 0.62, halfW * 0.62];
  const fromY = body.position.y + halfH - 2;
  const toY = fromY + probe;

  let best = null;
  let bestDist = Infinity;

  for (const dx of offsets) {
    const x = body.position.x + dx;
    let hits;
    try {
      hits = query.ray(candidates, { x, y: fromY }, { x, y: toY }, 2);
    } catch {
      continue;
    }
    if (!hits?.length) continue;

    // Closest surface under this sample point, not the deepest body.
    let local = null;
    let localDist = Infinity;
    for (const hit of hits) {
      const other = hit.body ?? hit.bodyB ?? hit.bodyA;
      if (!other || other === body) continue;
      if (other.ffDead) continue;

      // Matter returns the normal on the hit body pointing back along the ray
      // (down, +y, for a downward probe). Flip it so a surface normal points up.
      let normal = hit.normal ? { x: hit.normal.x, y: hit.normal.y } : null;
      if (normal) {
        if (normal.y > 0) normal = { x: -normal.x, y: -normal.y };
        // A steep face is a wall, not ground (spec 2.6: within 50 degrees).
        if (-normal.y < COS_MAX_SLOPE) continue;
      }
      /**
       * Matter's ray collision has no distance field, so measure how close the
       * surface sits to the feet using the body's top edge. For the axis-aligned
       * strips that make up floors this is exact; ramps are handled by the
       * centre sample winning outright.
       */
      const surfaceY = other.bounds?.min?.y ?? other.position.y;
      const dist = Math.abs(surfaceY - fromY);
      if (dist < localDist) {
        localDist = dist;
        local = { other, normal };
      }
    }
    if (!local) continue;

    // The centre sample wins outright; otherwise the nearest edge sample.
    if (dx === 0) {
      best = local;
      break;
    }
    if (bestDist === Infinity) {
      bestDist = 1;
      best = local;
    }
  }

  if (!best) return empty;

  const { other, normal } = best;
  const profile = materialOf(other);

  // Surface angle from the contact normal: 0 = flat, positive tilts down-right.
  let angle = 0;
  if (normal) {
    angle = Math.atan2(normal.x, -normal.y);
    if (Math.abs(angle) > MAX_STANDING_ANGLE) return empty;
  }

  return {
    grounded: true,
    body: other,
    material: materialKeyOf(other),
    profile,
    angle,
    normalX: normal?.x ?? 0,
    normalY: normal?.y ?? -1,
    // Spec 2.4: gravity component along the surface, signed so it pushes down.
    slopeAccel: 0.55 * Math.sin(angle),
    dynamic: !other.isStatic,
  };
}
