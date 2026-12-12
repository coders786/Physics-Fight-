import Phaser from 'phaser';
import { DEPTH, PALETTE, WORLD } from '../config/theme.js';
import { COLLISION, COLLISION_MASKS, OBJECT_MASSES, MATERIALS } from '../config/physicsConfig.js';
import { gridToWorldCenter, gridRectToWorldCenter } from '../utils/MathUtils.js';
import { DestructibleBlock } from '../entities/DestructibleBlock.js';

/**
 * Prop type -> geometry. Mass and material always come from OBJECT_MASSES so
 * there is exactly one source of truth for how heavy a thing is (spec 2.9).
 */
/**
 * Shared prop presets. The piano and boulder weapons launch these SAME bodies,
 * so a launched piano has exactly the mass and collider of an arena piano
 * (spec 3.4, spec 2.9).
 */
export const PROP_PRESETS = Object.freeze({
  crate: {
    shape: 'box',
    w: 52,
    h: 52,
    chamfer: 4,
    texture: 'prop_crate',
    mass: OBJECT_MASSES.smallCrate.mass,
    material: OBJECT_MASSES.smallCrate.material,
    restitution: OBJECT_MASSES.smallCrate.restitution,
  },
  largeCrate: {
    shape: 'box',
    w: 58,
    h: 58,
    chamfer: 4,
    texture: 'prop_crate',
    textureScale: 0.9,
    mass: OBJECT_MASSES.largeCrate.mass,
    material: OBJECT_MASSES.largeCrate.material,
    restitution: OBJECT_MASSES.largeCrate.restitution,
  },
  boulder: {
    shape: 'polygon',
    sides: 9,
    radius: 30,
    chamfer: 0,
    texture: 'prop_boulder',
    mass: OBJECT_MASSES.boulder.mass,
    material: OBJECT_MASSES.boulder.material,
    restitution: OBJECT_MASSES.boulder.restitution,
    frictionAir: OBJECT_MASSES.boulder.frictionAir,
    angularDamping: OBJECT_MASSES.boulder.angularDamping,
  },
  piano: {
    shape: 'box',
    w: 96,
    h: 62,
    chamfer: 3,
    texture: 'prop_piano',
    mass: OBJECT_MASSES.piano.mass,
    material: OBJECT_MASSES.piano.material,
    restitution: OBJECT_MASSES.piano.restitution,
    frictionAir: OBJECT_MASSES.piano.frictionAir,
    angularDamping: OBJECT_MASSES.piano.angularDamping,
  },
});

/**
 * ARENA BUILDER — converts a 22-column arena definition into aligned Matter
 * bodies, layered sprites and fighter spawn points.
 *
 * CHUNK 2/4 HOOK: `ArenaBuilder.build(arenaDef)` is the documented entry point.
 * It returns an `ArenaInstance` describing everything created so ArenaManager
 * can tear it all down deterministically (zero body leaks between rounds).
 */
export class ArenaBuilder {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics, effects, audio, destruction }
    this.physics = deps.physics;
    this.destruction = deps.destruction;
  }

  init() {
    return this;
  }

  /**
   * Build an arena. Returns:
   * {
   *   def, container, groundBodies, blocks, terrainBodies, propBodies,
   *   spawnPoints:{1,2}, domeLayers, teardown()
   * }
   */
  build(def) {
    const scene = this.scene;
    const container = scene.add.container(0, 0);
    container.setDepth(DEPTH.ARENA_STRUCT);

    const instance = {
      def,
      container,
      groundBodies: [],
      blocks: [],
      terrainBodies: [],
      propBodies: [],
      sprites: [],
      spawnPoints: {},
      domeLayers: [],
      fogLayers: [],
      teardown: null,
    };

    this._buildBackdrop(instance, def);
    this._buildTerrain(instance, def);
    this._buildBlocks(instance, def);
    this._buildProps(instance, def);
    this._buildSpawns(instance, def);
    this._buildForegroundFog(instance, def);

    instance.teardown = () => this._teardown(instance);
    return instance;
  }

  /* ------------------------------------------------------------------ */
  /*  Backdrop (non-physics)                                            */
  /* ------------------------------------------------------------------ */

  _buildBackdrop(instance, def) {
    const scene = this.scene;
    const variant = def.backdrop?.variant ?? 'yard';

    // Arena-floor wash: a soft horizontal band that seats the playfield.
    const band = scene.add.image(WORLD.WIDTH / 2, 520, 'mist_band');
    band.setDepth(DEPTH.ARENA_BG);
    band.setAlpha(def.backdrop?.fogAlpha ?? 0.2);
    band.setScale(1, 0.8);
    instance.domeLayers.push(band);

    // Distant skyline overlay specific to the arena variant.
    const skylineTex = variant === 'tundra' ? 'skyline_far' : 'skyline';
    if (scene.textures.exists(skylineTex)) {
      const sky = scene.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT - 26, skylineTex);
      sky.setOrigin(0.5, 1);
      sky.setDepth(DEPTH.SKYLINE);
      sky.setAlpha(variant === 'tundra' ? 0.95 : 0.9);
      if (variant === 'tundra') sky.setTint(0x9fc9d6);
      instance.domeLayers.push(sky);
    }

    // Vertical light shafts (industrial ambience).
    const shafts = scene.add.graphics();
    shafts.setDepth(DEPTH.ATMOSPHERE);
    const shaftColor = variant === 'tundra' ? 0xd9f2ff : 0xfff2cc;
    for (let i = 0; i < 3; i++) {
      const x = 260 + i * 380;
      shafts.fillStyle(shaftColor, 0.028);
      shafts.fillTriangle(x, 120, x + 120, 120, x - 40, 640);
    }
    instance.domeLayers.push(shafts);

    // Arena ID placard, bottom-left.
    const placard = scene.add.text(24, WORLD.HEIGHT - 34, `${def.id}  ·  ${def.name}`, {
      fontFamily: '"Barlow Condensed", sans-serif',
      fontSize: '15px',
      fontStyle: '600',
      color: '#BFD8D6',
      letterSpacing: 2,
    });
    placard.setAlpha(0.5);
    placard.setDepth(DEPTH.ATMOSPHERE);
    instance.domeLayers.push(placard);
  }

  /* ------------------------------------------------------------------ */
  /*  Terrain                                                           */
  /* ------------------------------------------------------------------ */

  _buildTerrain(instance, def) {
    for (const strip of def.terrain ?? []) {
      const { col, row, w = 1, h = 1, offsetX = 0, offsetY = 0 } = strip;
      const gridCentre = gridRectToWorldCenter(col, row, w, h);
      const centre = { x: gridCentre.x + offsetX, y: gridCentre.y + offsetY };
      const width = w * WORLD.TILE_SIZE;
      const height = h * WORLD.TILE_SIZE;
      const material = this.physics.getMaterial(strip.material ?? 'wood');

      const body = this.scene.matter.add.rectangle(centre.x, centre.y, width, height, {
        isStatic: true,
        label: `terrain_${strip.material ?? 'wood'}`,
        chamfer: { radius: 2 },
        friction: material.friction,
        frictionStatic: material.frictionStatic,
        restitution: material.restitution,
        // A `angle` in degrees lets a strip be a ramp (physics lab, 2.12).
        angle: strip.angle ? (strip.angle * Math.PI) / 180 : 0,
        collisionFilter: {
          category: COLLISION.TERRAIN,
          mask: COLLISION_MASKS.TERRAIN,
          group: 0,
        },
      });
      body.ffKind = 'terrain';
      body.ffGround = true;
      // Spec 2.4: the foot sensor reads this tag to pick controller multipliers.
      body.ffMaterial = strip.material ?? 'wood';
      this.physics.addBody(body, { kind: 'terrain' });
      instance.terrainBodies.push(body);
      if (strip.kind !== 'wall') instance.groundBodies.push(body);

      if (strip.visible === false) continue;

      // A rotated strip draws as one rotated slab; tiling a ramp leaves seams.
      if (strip.angle) {
        const img = this.scene.add.image(centre.x, centre.y, strip.texture ?? `block_${strip.material}`);
        img.setDisplaySize(width, height);
        img.setAngle(strip.angle);
        img.setDepth(DEPTH.ARENA_STRUCT);
        instance.sprites.push(img);
        continue;
      }

      // Tile the strip visually.
      const texture = strip.texture ?? `block_${strip.material ?? 'wood'}`;
      for (let cx = 0; cx < w; cx++) {
        for (let cy = 0; cy < h; cy++) {
          const key = this.scene.textures.exists(texture) ? texture : 'block_wood';
          const img = this.scene.add.image(
            centre.x - width / 2 + 29 + cx * WORLD.TILE_SIZE,
            centre.y - height / 2 + 29 + cy * WORLD.TILE_SIZE,
            key,
          );
          img.setDepth(DEPTH.ARENA_STRUCT);
          instance.sprites.push(img);
        }
      }

      // Surface trim: a bright lip line on top of the ground makes landings read.
      if (strip.kind === 'ground') {
        const lip = this.scene.add.rectangle(centre.x, centre.y - height / 2 + 1, width, 3, 0xffffff, 0.12);
        lip.setDepth(DEPTH.ARENA_STRUCT + 1);
        instance.sprites.push(lip);
      }
    }

    // Invisible kill-floor far below (prevents infinite fall computation).
    const floor = this.scene.matter.add.rectangle(WORLD.WIDTH / 2, 980, 2000, 60, {
      isStatic: true,
      label: 'kill_floor',
      collisionFilter: { category: COLLISION.TERRAIN, mask: 0, group: 0 },
    });
    floor.ffKind = 'terrain';
    this.physics.addBody(floor, { kind: 'terrain' });
    instance.terrainBodies.push(floor);
  }

  /* ------------------------------------------------------------------ */
  /*  Destructible blocks                                               */
  /* ------------------------------------------------------------------ */

  _buildBlocks(instance, def) {
    let index = 0;
    for (const blockDef of def.blocks ?? []) {
      const block = new DestructibleBlock(
        this.scene,
        { physics: this.physics, effects: this.$.effects, audio: this.$.audio },
        {
          ...blockDef,
          id: `${def.id}_block_${index}`,
        },
      );
      block.create();
      instance.blocks.push(block);
      index += 1;
    }
    this.destruction?.registerBlocks(instance.blocks);
  }

  /* ------------------------------------------------------------------ */
  /*  Props (crates — Chunk 2 turns these into tumbler physics toys)    */
  /* ------------------------------------------------------------------ */

  /**
   * Props (spec 2.9).
   *
   * Every prop gets its mass from OBJECT_MASSES and its material from the same
   * preset. Mass is set explicitly after the shape exists, so a 64 px boulder
   * is still 45 and a 100 px piano is 90 regardless of collider area.
   */
  _buildProps(instance, def) {
    for (const prop of def.props ?? []) {
      const preset = PROP_PRESETS[prop.type];
      if (!preset) continue;
      this._buildProp(instance, prop, preset);
    }
  }

  _buildProp(instance, prop, preset) {
    const centre = gridToWorldCenter(prop.col, prop.row);
    const x = centre.x + WORLD.TILE_SIZE / 2;
    const y = centre.y + WORLD.TILE_SIZE / 2;
    const material = this.physics.getMaterial(preset.material);
    const common = {
      label: `prop_${prop.type}`,
      chamfer: { radius: preset.chamfer },
      friction: material.friction,
      frictionStatic: material.frictionStatic,
      restitution: preset.restitution,
      frictionAir: preset.frictionAir ?? 0.008,
      collisionFilter: {
        category: COLLISION.HEAVY,
        mask: COLLISION_MASKS.HEAVY,
        group: 0,
      },
    };

    let body;
    if (preset.shape === 'polygon') {
      // A real polygon: nine flat faces, so the boulder rolls in steps.
      const verts = [];
      for (let i = 0; i < preset.sides; i++) {
        const a = (i / preset.sides) * Math.PI * 2;
        verts.push({ x: Math.cos(a) * preset.radius, y: Math.sin(a) * preset.radius });
      }
      body = this.scene.matter.add.fromVertices(x, y, [verts], common, true);
    } else if (preset.shape === 'compound') {
      // Piano: cabinet slab + three legs as one body, so it lands flat.
      const parts = [
        ...preset.parts.map((part) => ({
          ...part,
          x: x + part.x,
          y: y + part.y,
        })),
      ];
      body = this.scene.matter.add.fromVertices(x, y, parts, common, true);
    } else {
      body = this.scene.matter.add.rectangle(x, y, preset.w, preset.h, common);
    }
    if (!body) return;

    /**
     * Tag the body AND every part. Compound props (pianos, boulders) are
     * returned by `getAllBodies()` as their PARTS, not as the parent, so a tag
     * applied only to the parent is invisible to raycasts and contact filters.
     * That bug let bullets collide with a crate's collider while believing the
     * crate was terrain.
     */
    const tagProp = (b) => {
      if (!b) return;
      b.ffKind = 'prop';
      b.ffMaterial = preset.material;
      b.ffPreset = prop.type;
      b.ffAngularDamping = preset.angularDamping ?? null;
      b.ffPresetRef = preset;
      for (const part of b.parts ?? []) {
        if (part === b) continue;
        part.ffKind = 'prop';
        part.ffMaterial = preset.material;
        part.ffPreset = prop.type;
        part.ffParent = b;
      }
    };
    tagProp(body);
    // Spec 2.9: mass from the table, never from area x density.
    this.scene.matter.body.setMass(body, preset.mass);
    this.physics.addBody(body, { kind: 'prop' });

    const img = this.scene.add.image(x, y, preset.texture);
    img.setDepth(DEPTH.DYNAMIC_OBJ);
    if (preset.textureScale && preset.textureScale !== 1) img.setScale(preset.textureScale);
    // Rotation is synced from the body every visual frame (ArenaManager.addProps).
    instance.propBodies.push({ body, image: img });
    instance.sprites.push(img);
  }



  /* ------------------------------------------------------------------ */
  /*  Spawns                                                            */
  /* ------------------------------------------------------------------ */

  _buildSpawns(instance, def) {
    for (const playerId of [1, 2]) {
      const spawn = def.spawns?.[playerId] ?? { col: playerId === 1 ? 5 : 16, row: 9 };
      const centre = gridToWorldCenter(spawn.col, spawn.row);
      // Feet sit on the top of the spawn tile; body centre is 26px above.
      instance.spawnPoints[playerId] = {
        x: centre.x,
        y: centre.y + WORLD.TILE_SIZE / 2 - 26,
      };
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Foreground fog                                                    */
  /* ------------------------------------------------------------------ */

  _buildForegroundFog(instance, def) {
    const fog = this.scene.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT + 10, 'mist_band');
    fog.setOrigin(0.5, 1);
    fog.setDepth(DEPTH.FX_FOREGROUND);
    fog.setAlpha(def.backdrop?.fogAlpha ?? 0.18);
    instance.fogLayers.push(fog);

    // Subtle vignette to frame the corners of the playfield.
    if (this.scene.textures.exists('vignette')) {
      const vig = this.scene.add.image(WORLD.WIDTH / 2, WORLD.HEIGHT / 2, 'vignette');
      vig.setDepth(DEPTH.ATMOSPHERE + 1);
      vig.setAlpha(0.75);
      instance.fogLayers.push(vig);
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Teardown                                                          */
  /* ------------------------------------------------------------------ */

  _teardown(instance) {
    // `matter.world` can already be null when the scene is shutting down (e.g.
    // a teardown after ResultsScene took over). Guard every removal so cleanup
    // is idempotent and never throws mid-transition.
    const world = this.scene?.matter?.world ?? null;
    const removeBody = (body) => {
      if (!body) return;
      this.physics?.removeBody?.(body);
      try {
        world?.remove(body);
      } catch {
        /* already gone */
      }
    };

    for (const block of instance.blocks) {
      block.destroy();
    }
    instance.blocks.length = 0;
    for (const body of instance.terrainBodies) removeBody(body);
    instance.terrainBodies.length = 0;
    instance.groundBodies.length = 0;
    for (const prop of instance.propBodies) {
      removeBody(prop?.body);
      prop?.image?.destroy?.();
    }
    instance.propBodies.length = 0;
    for (const img of instance.sprites) img?.destroy?.();
    instance.sprites.length = 0;
    for (const layer of instance.domeLayers) layer?.destroy?.();
    for (const layer of instance.fogLayers) layer?.destroy?.();
    instance.domeLayers.length = 0;
    instance.fogLayers.length = 0;
    instance.container?.destroy?.();
    instance.container = null;
    this.destruction?.clear();
  }

  destroy() {
    this.despawn?.();
    this.scene = null;
  }
}

// Left here deliberately: Phaser import keeps the module graph stable for DI
// swaps in Chunk 3 (ArenaBuilder may use RenderTextures then).
export { Phaser, PALETTE };
