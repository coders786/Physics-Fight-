import Phaser from 'phaser';
import { DEPTH, PALETTE, WORLD } from '../config/theme.js';
import { COLLISION, COLLISION_MASKS } from '../config/physicsConfig.js';
import { gridToWorldCenter, gridRectToWorldCenter } from '../utils/MathUtils.js';
import { DestructibleBlock } from '../entities/DestructibleBlock.js';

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
      const { col, row, w = 1, h = 1 } = strip;
      const centre = gridRectToWorldCenter(col, row, w, h);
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
        collisionFilter: {
          category: COLLISION.TERRAIN,
          mask: COLLISION_MASKS.TERRAIN,
          group: 0,
        },
      });
      body.ffKind = 'terrain';
      body.ffGround = true;
      this.physics.addBody(body, { kind: 'terrain' });
      instance.terrainBodies.push(body);
      if (strip.kind !== 'wall') instance.groundBodies.push(body);

      if (strip.visible === false) continue;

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

  _buildProps(instance, def) {
    for (const prop of def.props ?? []) {
      if (prop.type !== 'crate') continue;
      const centre = gridToWorldCenter(prop.col, prop.row);
      const x = centre.x + WORLD.TILE_SIZE / 2;
      const y = centre.y + WORLD.TILE_SIZE / 2;
      const body = this.scene.matter.add.rectangle(x, y, 52, 52, {
        label: 'prop_crate',
        chamfer: { radius: 4 },
        friction: 0.7,
        frictionStatic: 0.9,
        restitution: 0.1,
        density: 0.0016,
        collisionFilter: {
          category: COLLISION.PROP,
          mask: COLLISION_MASKS.PROP,
          group: 0,
        },
      });
      body.ffKind = 'prop';
      this.physics.addBody(body, { kind: 'prop' });
      const img = this.scene.add.image(x, y, 'prop_crate');
      img.setDepth(DEPTH.DYNAMIC_OBJ);
      instance.propBodies.push({ body, image: img });
      instance.sprites.push(img);
    }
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
