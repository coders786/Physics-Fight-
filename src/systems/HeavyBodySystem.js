import { PROP_PRESETS } from '../arenas/ArenaBuilder.js';
import { COLLISION, COLLISION_MASKS, OBJECT_MASSES } from '../config/physicsConfig.js';
import { DEPTH } from '../config/theme.js';

/**
 * HEAVY BODY SYSTEM — the physical projectiles behind the piano and boulder
 * launchers (spec 3.4, 3.2 `heavyBody`).
 *
 * A launched piano is not a bullet with a piano sprite: it is the same mass-90
 * rigid body the arena spawns, fired at 12 px/step. All of its damage comes
 * from ContactManager's impact formula, which is why these weapons carry
 * `damage: 0` in the table.
 *
 * Rules honoured here:
 *   - `maxOnField` per type; launching a third piano removes the OLDEST piano
 *   - never a fixed damage value: the body's mass and speed do the work
 *   - bodies report their impact speed and mass on tile contact (Chunk 4 hook)
 */
export class HeavyBodySystem {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics, effects, audio, destruction, combat }
    /** @type {Array<{type,body,image,ownerId,spawnedTick}>} */
    this.bodies = [];
    this.stats = { spawned: 0, removed: 0, oldestRemoved: 0 };
    this._seq = 0;
  }

  init() {
    return this;
  }

  get presetTable() {
    return PROP_PRESETS;
  }

  /** Count of a given type currently on the field. */
  countOf(type) {
    return this.bodies.reduce((n, b) => n + (b.type === type ? 1 : 0), 0);
  }

  /**
   * Spawn a launched heavy body. Returns the record or null when the preset is
   * unknown.
   */
  spawn({ preset = 'piano', x, y, angle = 0, speed = 12, spin = 0, ownerId = 0, maxOnField = 2 }) {
    const def = PROP_PRESETS[preset];
    if (!def) return null;

    // Oldest-out: launching past the cap removes the oldest of the same type.
    while (this.countOf(preset) >= maxOnField) {
      const oldest = this.bodies.find((b) => b.type === preset);
      if (!oldest) break;
      this.remove(oldest, 'replaced');
      this.stats.oldestRemoved += 1;
    }

    const material = this.$.physics.getMaterial(def.material);
    const common = {
      label: `launched_${preset}`,
      chamfer: { radius: def.chamfer ?? 0 },
      friction: material.friction,
      frictionStatic: material.frictionStatic,
      restitution: def.restitution ?? 0.1,
      frictionAir: def.frictionAir ?? 0.008,
      collisionFilter: {
        category: COLLISION.HEAVY,
        mask: COLLISION_MASKS.HEAVY,
        group: 0,
      },
    };

    let body;
    if (def.shape === 'polygon') {
      const verts = [];
      for (let i = 0; i < def.sides; i++) {
        const a = (i / def.sides) * Math.PI * 2;
        verts.push({ x: Math.cos(a) * def.radius, y: Math.sin(a) * def.radius });
      }
      body = this.scene.matter.add.fromVertices(x, y, [verts], common, true);
    } else {
      body = this.scene.matter.add.rectangle(x, y, def.w, def.h, common);
    }
    if (!body) return null;

    this.scene.matter.body.setMass(body, OBJECT_MASSES[preset]?.mass ?? def.mass);
    /**
     * A compound heavy body is seen by `getAllBodies()` as its parts, so the
     * tags below must be mirrored onto every part or raycasts and light-round
     * filters will treat the piano as terrain.
     */
    const tag = (b) => {
      if (!b) return;
      b.ffKind = 'prop';
      b.ffMaterial = def.material;
      b.ffPreset = preset;
      b.ffLaunched = true;
      b.ffHp = preset === 'piano' ? 160 : 180;
      b.ffMaxHp = b.ffHp;
      b.ffOwner = ownerId;
    };
    tag(body);
    for (const part of body.parts ?? []) if (part !== body) { tag(part); part.ffParent = body; }
    this.$.physics.addBody(body, { kind: 'prop' });

    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed;
    this.scene.matter.body.setVelocity(body, { x: vx, y: vy });
    if (spin) this.scene.matter.body.setAngularVelocity(body, spin);

    const image = this.scene.add
      .image(x, y, def.texture)
      .setDepth(DEPTH.DYNAMIC_OBJ);
    if (def.textureScale && def.textureScale !== 1) image.setScale(def.textureScale);

    this._seq += 1;
    const record = {
      id: `heavy_${this._seq}`,
      type: preset,
      body,
      image,
      ownerId,
      speed,
      launchedAt: this.$.physics?.tick ?? 0,
    };
    this.bodies.push(record);
    this.stats.spawned += 1;
    this.$.audio?.play?.(preset === 'piano' ? 'piano_launch' : 'boulder_launch');
    this.$.effects?.shake?.(preset === 'piano' ? 3 : 2);
    return record;
  }

  remove(record, reason = 'expired') {
    if (!record) return;
    const idx = this.bodies.indexOf(record);
    if (idx >= 0) this.bodies.splice(idx, 1);
    try {
      this.$.physics?.removeBody?.(record.body);
      this.scene?.matter?.world?.remove?.(record.body);
    } catch {
      /* already gone */
    }
    record.image?.destroy();
    if (reason === 'replaced') {
      this.$.effects?.debrisPuff?.(record.body.position.x, record.body.position.y, 'debris_wood', 5);
    }
    this.stats.removed += 1;
  }

  /** Body -> record lookup for ContactManager / tile-impact reporting. */
  recordForBody(body) {
    return this.bodies.find((b) => b.body === body) ?? null;
  }

  /** Render-rate sprite sync; the Matter body is authoritative. */
  sync() {
    for (const record of this.bodies) {
      if (!record.body || !record.image) continue;
      record.image.setPosition(record.body.position.x, record.body.position.y);
      record.image.setRotation(record.body.angle ?? 0);
    }
  }

  /** Bodies below the kill plane are gone; keep the field clean. */
  update() {
    for (const record of this.bodies.slice()) {
      const y = record.body?.position?.y ?? 99999;
      if (y > 900) this.remove(record, 'fell');
    }
    this.sync();
  }

  reset() {
    for (const record of this.bodies.slice()) this.remove(record, 'reset');
    this.bodies = [];
    this.stats = { spawned: 0, removed: 0, oldestRemoved: 0 };
  }

  destroy() {
    this.reset();
    this.scene = null;
  }
}

export { PROP_PRESETS };
