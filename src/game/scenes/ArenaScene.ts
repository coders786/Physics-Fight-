import Phaser from 'phaser';
import { sound } from '../audio';
import {
  createPixelText,
  createReturnButton,
  createViewportBackdrop,
  fitWorldCamera,
  getWorldView,
} from '../backdrop';
import {
  BLOCK_SIZE,
  BlockMaterial,
  BURN_DURATION_MS,
  CAGE_DURATION_MS,
  COLORS,
  DASH_COOLDOWN_MS,
  DASH_ENERGY_COST,
  DASH_REGEN_DELAY_MS,
  FIXED_STEP_MS,
  GAME_HEIGHT,
  GAME_WIDTH,
  GROUND_HEIGHT,
  MAX_ENERGY,
  MOVE,
  OVERDRIVE_DURATION_MS,
  PHYSICS_HZ,
  PickupType,
  PLAYER_MAX_HP,
  PLAYER_SIZE,
  SHIELD_DURATION_MS,
  STEP_VEL_SCALE,
  WEAPON_SPECS,
  WeaponId,
  BLOCK_MAX_HP,
  BLOCK_CRACK_RATIO,
  GRAVITY_Y,
} from '../constants';
import {
  ARENAS,
  ArenaBlueprint,
  checkRoundOutcome,
  computeCollisionImpact,
  computeDamageAndKnockback,
  computeEdgeEquilibrium,
  computeEnergyStep,
  deriveEnergyProfile,
  computeJointStress,
  computeJumpHoldStep,
  computeMovementStep,
  computeNewtonianMomentumTransfer,
  computeWindStep,
  getEnergyBarState,
  getHealthBarColor,
  gridToWorld,
  KeyboardAimState,
  pickRandomArenaIndex,
  pickRandomWeaponId,
  segmentIntersectsAABB,
  SurfaceKind,
  updateKeyboardAimState,
  WindState,
  computeWeightSquash,
  projectileGravityCompensation,
} from '../rules';
import { playShutterReveal, transitionWithShutter } from '../shutter';
import { ensureGameTextures, WEAPON_ART } from '../textures';
import { TouchControls } from '../touch';

const PARTICLE_POOL_SIZE = 96;
const FLAME_POOL_SIZE = 40;
const SNOW_COUNT = 36;

interface ArenaSceneData {
  p1Score?: number;
  p2Score?: number;
  lastArenaIndex?: number | null;
  shutterReveal?: boolean;
}

// Held weapons are drawn pivoted on their *grip*, so the sprite extends forward
// from the fighter's hands instead of being centred on (and half swallowed by)
// the cube. x/y are fractions of the trimmed sprite: the grip and the drop
// below the arm line.
interface WeaponHold {
  x: number;
  y: number;
}

const WEAPON_HOLD: Record<WeaponId, WeaponHold> = {
  handgun: { x: 0.32, y: 0.62 },
  smg: { x: 0.24, y: 0.6 },
  sniper: { x: 0.26, y: 0.5 },
  flamethrower: { x: 0.29, y: 0.55 },
  plasma: { x: 0.5, y: 0.78 },
  boulder: { x: 0.34, y: 0.82 },
  piano: { x: 0.24, y: 0.72 },
  cage: { x: 0.5, y: 0.88 },
  jet: { x: 0.3, y: 0.6 },
  laser: { x: 0.16, y: 0.6 },
  rocket: { x: 0.15, y: 0.6 },
  staff: { x: 0.15, y: 0.55 },
};

/**
 * How long each held weapon is drawn, in game pixels - the fighter cube is 48.
 *
 * The sprites used to be scaled by eye (0.6-0.85 of a 24-48px source), which
 * left a "grand piano" 36px wide: smaller than the cube carrying it, so at
 * ordinary zoom the fighters looked empty-handed. Anchoring every weapon to a
 * readable length relative to the fighter makes the whole arsenal legible
 * whatever the screen size, and keeps muzzles, hand offsets and hit sparks in
 * the same units.
 */
/** Scale a packed 0xRRGGBB colour's brightness (clamped). */
function darkenHex(color: number, factor: number): number {
  const ch = (shift: number) => Math.max(0, Math.min(255, Math.round(((color >> shift) & 0xff) * factor)));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

const WEAPON_DRAWN_WIDTH: Record<WeaponId, number> = {
  handgun: 52,
  smg: 68,
  sniper: 104,
  flamethrower: 84,
  plasma: 60,
  boulder: 66,
  piano: 82,
  cage: 62,
  jet: 74,
  laser: 94,
  rocket: 92,
  staff: 96,
};

/** Distance from the cube's centre to the back end of a held weapon, and how low
 * the hands hang below the arm line. */
const WEAPON_HAND_REAR = 32;
const WEAPON_HAND_DROP = 14;
/** The weapon's lower edge never goes further than this below the cube's centre
 * (the cube is 48 tall, so 26 keeps it just kissing the fighter's feet). */
const WEAPON_HAND_FLOOR = 26;

interface TerrainBlock {
  sprite: Phaser.Physics.Matter.Image;
  body: MatterJS.BodyType;
  material: BlockMaterial;
  hp: number;
  maxHp: number;
  damaged: boolean;
  pillarGroup?: string;
  joints: StructuralJoint[];
  /** Anchored structural stone: it dents and shakes but never breaks. */
  bedrock: boolean;
  destroyed: boolean;
}

interface StructuralJoint {
  constraint: MatterJS.ConstraintType;
  a: TerrainBlock;
  b: TerrainBlock;
  restLen: number;
  maxStretchPx: number;
  broken: boolean;
}

interface Fighter {
  id: 1 | 2;
  bodySprite: Phaser.Physics.Matter.Image;
  body: MatterJS.BodyType;
  shadowSprite: Phaser.GameObjects.Image;
  weaponSprite: Phaser.GameObjects.Image;
  eyesSprite: Phaser.GameObjects.Image;
  auraSprite: Phaser.GameObjects.Image;
  flashSprite: Phaser.GameObjects.Image;
  flashMs: number;
  cageOverlay: Phaser.GameObjects.Image;
  weaponId: WeaponId;
  hp: number;
  hpGhost: number;
  facing: 1 | -1;
  aimAngle: number;
  aimState: KeyboardAimState;
  energy: number;
  energyRegenDelayMs: number;
  lowEnergyFlashMs: number;
  dashCooldownMs: number;
  dashActiveMs: number;
  overdriveMs: number;
  shieldMs: number;
  burnMs: number;
  burnTickMs: number;
  cagedMs: number;
  fireCooldownMs: number;
  /** SMG spray accuracy bloom (0 = laser-steady trigger, 1 = fully sprayed). */
  bloom: number;
  /** Per-weapon recovery rate and pause (derived from the weapon's factors). */
  regenPerSec: number;
  /** Remaining time the jet dash keeps homing in on the opponent. */
  jetSeekMs: number;
  regenDelayMs: number;
  groundedFrames: number;
  surfaceKind: SurfaceKind;
  groundNormalY: number;
  groundNormalX: number;
  groundVx: number;
  groundBlock?: TerrainBlock;
  onSolidFloor: boolean;
  coyoteMs: number;
  jumpHoldMs: number;
  jumpBufferMs: number;
  jumpLeaveMs: number;
  knockbackMs: number;
  blockImpactCooldownMs: number;
  bodyBashCooldownMs: number;
  airDragJitter: number;
  prevVy: number;
  squintMs: number;
  blinkMs: number;
  nextBlinkMs: number;
  jetActiveMs: number;
  jetHitCooldownMs: number;
  eyeState: 'normal' | 'squint' | 'ko';
  auraState: 'none' | 'shield' | 'energy';
  dead: boolean;
}

interface Projectile {
  sprite: Phaser.Physics.Matter.Image;
  ownerId: 1 | 2;
  kind:
    | 'cage'
    | 'boulder'
    | 'plasma'
    | 'sniper'
    | 'smg'
    | 'handgun'
    | 'rocket'
    | 'piano'
    | 'staff';
  damage: number;
  knockback: number;
  prevX: number;
  prevY: number;
  ttlMs: number;
  armDelayMs: number;
  /** Rail rounds keep flying after this many more penetrations. */
  pierceLeft: number;
  /** Crystal staff round steers toward the opponent. */
  homing: boolean;
  /** Ricochet charge counter (each level adds speed and damage). */
  bounces: number;
  /** Bodies already damaged by a piercing round. */
  hitIds: Set<number>;
  /** Per-body gravity multiplier (1 = full weight, 0 = floats). */
  gravityScale: number;
  /** Heavy physical object: tumbles, crushes blocks and never balloons. */
  heavy: boolean;
  destroyed: boolean;
}

interface BeamHazard {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  ms: number;
  ownerId: 1 | 2;
  hitIds: Set<number>;
}

interface FlameSlot {
  sprite: Phaser.GameObjects.Image;
  active: boolean;
  ownerId: 1 | 2;
  vx: number;
  vy: number;
  lifeMs: number;
  maxLifeMs: number;
  hitMask: number;
}

interface ParticleSlot {
  sprite: Phaser.GameObjects.Image;
  active: boolean;
  vx: number;
  vy: number;
  lifeMs: number;
  maxLifeMs: number;
}

interface PickupEntity {
  sprite: Phaser.Physics.Matter.Image;
  type: PickupType;
  ttlMs: number;
  destroyed: boolean;
}

export class ArenaScene extends Phaser.Scene {
  private p1Score = 0;
  private p2Score = 0;
  private lastArenaIndex: number | null = null;
  private shutterReveal = false;
  private arenaIndex = 0;
  private blueprint!: ArenaBlueprint;
  private touch?: TouchControls;
  private buildStamp?: Phaser.GameObjects.Text;

  private p1!: Fighter;
  private p2!: Fighter;

  private blocks: TerrainBlock[] = [];
  private joints: StructuralJoint[] = [];
  private bodyToBlock = new Map<number, TerrainBlock>();
  private projectiles: Projectile[] = [];
  private bodyToProj = new Map<number, Projectile>();
  private pickups: PickupEntity[] = [];
  private bodyToPickup = new Map<number, PickupEntity>();

  // Fixed zero-GC pools
  private particlePool: ParticleSlot[] = [];
  private particleCursor = 0;
  private flamePool: FlameSlot[] = [];
  private flameCursor = 0;
  private beamGfx!: Phaser.GameObjects.Graphics;
  private beamAlpha = 0;
  private beamHazards: BeamHazard[] = [];
  private aimGfx!: Phaser.GameObjects.Graphics;

  // Batched snow typed arrays
  private weatherGfx!: Phaser.GameObjects.Graphics;
  private snowX = new Float32Array(SNOW_COUNT);
  private snowY = new Float32Array(SNOW_COUNT);
  private snowVx = new Float32Array(SNOW_COUNT);
  private snowVy = new Float32Array(SNOW_COUNT);

  private hudGfx!: Phaser.GameObjects.Graphics;
  private lastHudKey = '';
  private lastDatasetKey = '';
  private p1ScoreText!: Phaser.GameObjects.Text;
  private p2ScoreText!: Phaser.GameObjects.Text;
  private p1WeaponName!: Phaser.GameObjects.Text;
  private p2WeaponName!: Phaser.GameObjects.Text;
  private p1WeaponTag!: Phaser.GameObjects.Text;
  private p2WeaponTag!: Phaser.GameObjects.Text;
  private badgeContainer?: Phaser.GameObjects.Container;
  /** HUD layout in world units, derived from the visible viewport each resize. */
  private ui = {
    left: 0,
    top: 0,
    right: GAME_WIDTH,
    bottom: GAME_HEIGHT,
    width: GAME_WIDTH,
    height: GAME_HEIGHT,
    margin: 16,
    barW: Math.round(GAME_WIDTH * 0.255),
    hpH: 26,
    energyH: 14,
    pad: 6,
    scale: 1,
  };
  private pickupSpawnMs = 12000;
  private roundEnded = false;
  private hitstopMs = 0;
  private koSlowMoMs = 0;
  private physicsAccumMs = 0;
  private fpsSampleMs = 0;
  private fpsFrameCount = 0;
  private currentFps = 90;
  private windState: WindState = { currentVx: 0, targetVx: 0, timerMs: 2500 };
  private readonly tmpVec = { x: 0, y: 0 };
  private readonly latchP1 = { upJust: false, dashJust: false, shootJust: false };
  private readonly latchP2 = { upJust: false, dashJust: false, shootJust: false };

  private keys!: {
    p1Left: Phaser.Input.Keyboard.Key;
    p1Right: Phaser.Input.Keyboard.Key;
    p1Up: Phaser.Input.Keyboard.Key;
    p1Down: Phaser.Input.Keyboard.Key;
    p1Dash: Phaser.Input.Keyboard.Key;
    p1Shoot: Phaser.Input.Keyboard.Key;
    p2Left: Phaser.Input.Keyboard.Key;
    p2Right: Phaser.Input.Keyboard.Key;
    p2Up: Phaser.Input.Keyboard.Key;
    p2Down: Phaser.Input.Keyboard.Key;
    p2Dash: Phaser.Input.Keyboard.Key;
    p2Shoot: Phaser.Input.Keyboard.Key;
  };

  private catTerrain = 0;
  private catP1 = 0;
  private catP2 = 0;
  private catProj = 0;
  private catPickup = 0;

  private onCollisionActive?: (event: Phaser.Physics.Matter.Events.CollisionActiveEvent) => void;
  private onCollisionStart?: (event: Phaser.Physics.Matter.Events.CollisionStartEvent) => void;
  private onWindowBlur?: () => void;
  private onVisibilityChange?: () => void;

  constructor() {
    super({ key: 'ArenaScene' });
  }

  public init(data?: ArenaSceneData): void {
    this.p1Score = data?.p1Score ?? 0;
    this.p2Score = data?.p2Score ?? 0;
    this.lastArenaIndex = data?.lastArenaIndex ?? null;
    this.shutterReveal = Boolean(data?.shutterReveal);
  }

  public create(): void {
    document.body.dataset.state = 'playing';
    ensureGameTextures(this);
    fitWorldCamera(this);
    playShutterReveal(this, { shutterReveal: this.shutterReveal });

    this.blocks.length = 0;
    this.joints.length = 0;
    this.bodyToBlock.clear();
    this.projectiles.length = 0;
    this.bodyToProj.clear();
    this.pickups.length = 0;
    this.bodyToPickup.clear();
    this.particlePool.length = 0;
    this.flamePool.length = 0;
    this.particleCursor = 0;
    this.flameCursor = 0;
    this.beamAlpha = 0;
    this.lastHudKey = '';
    this.lastDatasetKey = '';
    this.roundEnded = false;
    this.hitstopMs = 0;
    this.koSlowMoMs = 0;
    this.physicsAccumMs = 0;
    this.fpsSampleMs = 0;
    this.fpsFrameCount = 0;
    this.currentFps = 90;
    this.pickupSpawnMs = 11000;
    this.windState = { currentVx: 0, targetVx: 0, timerMs: 2200 };

    // Deterministic fixed-timestep Matter world setup (90 Hz native simulation)
    this.matter.world.autoUpdate = false;
    this.matter.world.setGravity(0, 1.9);
    this.catTerrain = this.matter.world.nextCategory();
    this.catP1 = this.matter.world.nextCategory();
    this.catP2 = this.matter.world.nextCategory();
    this.catProj = this.matter.world.nextCategory();
    this.catPickup = this.matter.world.nextCategory();

    const allDynamicMask =
      this.catTerrain | this.catP1 | this.catP2 | this.catProj | this.catPickup;

    // Invisible side barriers & ceiling (zero wall/ceiling friction so players never stick)
    this.matter.add.rectangle(-28, GAME_HEIGHT / 2, 56, GAME_HEIGHT * 3, {
      isStatic: true,
      friction: 0,
      frictionStatic: 0,
      restitution: 0.14,
      label: 'wall',
      collisionFilter: { category: this.catTerrain, mask: allDynamicMask },
    });
    this.matter.add.rectangle(GAME_WIDTH + 28, GAME_HEIGHT / 2, 56, GAME_HEIGHT * 3, {
      isStatic: true,
      friction: 0,
      frictionStatic: 0,
      restitution: 0.14,
      label: 'wall',
      collisionFilter: { category: this.catTerrain, mask: allDynamicMask },
    });
    this.matter.add.rectangle(GAME_WIDTH / 2, -160, GAME_WIDTH + 120, 40, {
      isStatic: true,
      friction: 0,
      frictionStatic: 0,
      label: 'ceiling',
      collisionFilter: { category: this.catTerrain, mask: allDynamicMask },
    });

    const params = new URLSearchParams(window.location.search);
    const forcedArena = Number(params.get('arena'));
    if (forcedArena >= 1 && forcedArena <= ARENAS.length) {
      this.arenaIndex = forcedArena - 1;
    } else {
      this.arenaIndex = pickRandomArenaIndex(this.lastArenaIndex);
    }
    this.blueprint = ARENAS[this.arenaIndex];

    const forcedP1W = params.get('p1w') as WeaponId | null;
    const forcedP2W = params.get('p2w') as WeaponId | null;
    const p1Weapon =
      forcedP1W && WEAPON_SPECS[forcedP1W] ? forcedP1W : pickRandomWeaponId();
    const p2Weapon =
      forcedP2W && WEAPON_SPECS[forcedP2W] ? forcedP2W : pickRandomWeaponId();

    const isGrounded = this.blueprint.hasGroundFloor;
    const groundY = GAME_HEIGHT - GROUND_HEIGHT;
    const groundTexKey = 'arena_ground_minecraft_cached';

    if (isGrounded) {
      // Solid bedrock ground floor across arena bottom (Grounded Arena)
      this.matter.add.rectangle(
        GAME_WIDTH / 2,
        GAME_HEIGHT - GROUND_HEIGHT / 2 + 24,
        GAME_WIDTH + 120,
        GROUND_HEIGHT + 48,
        {
          isStatic: true,
          friction: 0.55,
          frictionStatic: 0.95,
          restitution: 0.04,
          label: 'ground',
          collisionFilter: { category: this.catTerrain, mask: allDynamicMask },
        }
      );

      if (!this.textures.exists(groundTexKey)) {
        const gTex = this.textures.createCanvas(groundTexKey, GAME_WIDTH, GROUND_HEIGHT);
        if (gTex) {
          const ctx = gTex.getContext();
          // Layer 1: Dark bedrock base (y: 20 to 34)
          ctx.fillStyle = `#${COLORS.BEDROCK_BASE.toString(16).padStart(6, '0')}`;
          ctx.fillRect(0, 20, GAME_WIDTH, 14);
          ctx.fillStyle = `#${COLORS.BEDROCK_DARK.toString(16).padStart(6, '0')}`;
          for (let bx = 0; bx < GAME_WIDTH; bx += 14) {
            ctx.fillRect(bx, 22 + ((bx * 7) % 8), 6, 4);
          }
          ctx.fillStyle = `#${COLORS.BEDROCK_LIGHT.toString(16).padStart(6, '0')}`;
          for (let bx = 0; bx < GAME_WIDTH; bx += 18) {
            ctx.fillRect(bx + 4, 21 + ((bx * 11) % 7), 5, 3);
          }

          // Layer 2: Rich dark dirt middle (y: 7 to 21)
          ctx.fillStyle = `#${COLORS.DIRT_BASE.toString(16).padStart(6, '0')}`;
          ctx.fillRect(0, 7, GAME_WIDTH, 14);
          ctx.fillStyle = `#${COLORS.DIRT_DARK.toString(16).padStart(6, '0')}`;
          for (let dx = 0; dx < GAME_WIDTH; dx += 12) {
            ctx.fillRect(dx + 2, 9 + ((dx * 5) % 8), 4, 4);
          }
          ctx.fillStyle = `#${COLORS.DIRT_LIGHT.toString(16).padStart(6, '0')}`;
          for (let dx = 0; dx < GAME_WIDTH; dx += 16) {
            ctx.fillRect(dx + 5, 11 + ((dx * 9) % 7), 3, 3);
          }

          // Layer 3: Minecraft-style stepped pixel grass overhangs (y: 5 to 11)
          ctx.fillStyle = `#${COLORS.GRASS_SHADOW.toString(16).padStart(6, '0')}`;
          for (let gx = 0; gx < GAME_WIDTH; gx += 8) {
            const h = 3 + ((gx * 3) % 4);
            ctx.fillRect(gx, 5, 5, h);
          }
          ctx.fillStyle = `#${COLORS.GRASS_TOP.toString(16).padStart(6, '0')}`;
          for (let gx = 0; gx < GAME_WIDTH; gx += 8) {
            const h = 2 + ((gx * 3) % 4);
            ctx.fillRect(gx, 4, 4, h);
          }

          // Layer 4: Vibrant grass top crust (y: 1 to 5)
          ctx.fillStyle = `#${COLORS.GRASS_TOP.toString(16).padStart(6, '0')}`;
          ctx.fillRect(0, 1, GAME_WIDTH, 4);

          // Layer 5: Grass blade tufts poking up along surface
          ctx.fillStyle = `#${COLORS.GRASS_HIGHLIGHT.toString(16).padStart(6, '0')}`;
          for (let tx = 0; tx < GAME_WIDTH; tx += 12) {
            ctx.fillRect(tx, 0, 2, 2);
            ctx.fillRect(tx + 4, 1, 2, 2);
          }

          // Layer 6: Vertical grid seams aligned with BLOCK_SIZE
          ctx.fillStyle = `#${COLORS.BEDROCK_DARK.toString(16).padStart(6, '0')}`;
          for (let gx = 0; gx <= GAME_WIDTH; gx += BLOCK_SIZE) {
            ctx.fillRect(gx - 1, 7, 2, GROUND_HEIGHT - 7);
          }

          // Layer 7: Crisp black top line
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, GAME_WIDTH, 1);
          gTex.refresh();
        }
      }

      this.add.image(GAME_WIDTH / 2, groundY + GROUND_HEIGHT / 2, groundTexKey).setDepth(4);
      // Everything below the arena (and beside it) is painted by the viewport
      // backdrop so the floor reads as continuous at any window size.
      createViewportBackdrop(this, {
        mode: 'grounded',
        groundTop: groundY,
      });
    } else {
      // Abyss arena: no ground body, so the whole area under the arena is void.
      createViewportBackdrop(this, {
        mode: 'abyss',
        voidTop: GAME_HEIGHT - 70,
        foregroundVoid: true,
      });
    }

    this.initPools();
    this.buildArenaTerrain(this.blueprint);
    this.p1 = this.createFighter(1, this.blueprint.p1Spawn.x, this.blueprint.p1Spawn.y, p1Weapon);
    this.p2 = this.createFighter(2, this.blueprint.p2Spawn.x, this.blueprint.p2Spawn.y, p2Weapon);
    // Some blueprints put spawns very close to a tower/deck cap: lift the
    // fighters clear so they never start half-buried in the terrain.
    this.liftOutOfTerrain(this.p1);
    this.liftOutOfTerrain(this.p2);

    this.weatherGfx = this.add.graphics().setDepth(-10);
    if (this.blueprint.hasSnowWeather) {
      for (let i = 0; i < SNOW_COUNT; i++) {
        this.snowX[i] = Math.random() * GAME_WIDTH;
        this.snowY[i] = Math.random() * GAME_HEIGHT;
        this.snowVx[i] = Phaser.Math.FloatBetween(-18, 18);
        this.snowVy[i] = Phaser.Math.FloatBetween(38, 72);
      }
    }

    this.setupHud();
    this.setupInput();
    this.setupCollisions();

    createReturnButton(this, () => {
      sound.jump();
      transitionWithShutter(this, 'TitleScene');
    });

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.cleanup());
    this.syncBodyDataset();

    // Test/telemetry hook: lets the headless motion probe inspect raw physics state.
    if (params.get('debug') === '1') {
      (window as unknown as { __ff?: ArenaScene }).__ff = this;
    }
  }

  private initPools(): void {
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const sprite = this.add
        .image(-100, -100, 'pixel_dot')
        .setDisplaySize(7, 7)
        .setDepth(28)
        .setActive(false)
        .setVisible(false);
      this.particlePool.push({
        sprite,
        active: false,
        vx: 0,
        vy: 0,
        lifeMs: 0,
        maxLifeMs: 1,
      });
    }

    for (let i = 0; i < FLAME_POOL_SIZE; i++) {
      const sprite = this.add
        .image(-100, -100, 'pixel_dot')
        .setDisplaySize(16, 16)
        .setDepth(22)
        .setActive(false)
        .setVisible(false);
      this.flamePool.push({
        sprite,
        active: false,
        ownerId: 1,
        vx: 0,
        vy: 0,
        lifeMs: 0,
        maxLifeMs: 390,
        hitMask: 0,
      });
    }

    this.beamGfx = this.add.graphics().setDepth(30).setVisible(false);
    this.aimGfx = this.add.graphics().setDepth(35);
  }

  private cleanup(): void {
    if (this.onCollisionActive) {
      this.matter?.world?.off('collisionactive', this.onCollisionActive);
      this.onCollisionActive = undefined;
    }
    if (this.onCollisionStart) {
      this.matter?.world?.off('collisionstart', this.onCollisionStart);
      this.onCollisionStart = undefined;
    }
    this.touch?.destroyAll();
    this.touch = undefined;
    if (this.onWindowBlur) {
      window.removeEventListener('blur', this.onWindowBlur);
      this.onWindowBlur = undefined;
    }
    if (this.onVisibilityChange) {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.onVisibilityChange = undefined;
    }
    this.input.keyboard?.removeAllListeners();
    this.bodyToBlock.clear();
    this.bodyToProj.clear();
    this.bodyToPickup.clear();
    this.blocks.length = 0;
    this.joints.length = 0;
    this.projectiles.length = 0;
    this.pickups.length = 0;
    this.particlePool.length = 0;
    this.flamePool.length = 0;
  }

  private buildArenaTerrain(bp: ArenaBlueprint): void {
    const gridMap = new Map<string, TerrainBlock>();

    for (const def of bp.blocks) {
      const pos = gridToWorld(def.col, def.rowFromBottom);
      const texKey =
        def.material === 'wood'
          ? 'block_wood'
          : def.material === 'ice'
            ? 'block_ice'
            : def.material === 'snow'
              ? 'block_snow'
              : 'block_stone';

      const friction =
        def.material === 'ice'
          ? 0.04
          : def.material === 'snow'
            ? 0.42
            : 0.9;
      const density =
        def.material === 'stone'
          ? def.bridgeGroup
            ? 0.0028
            : 0.0068
          : def.material === 'wood'
            ? 0.0028
            : 0.0016;
      const maxHp = BLOCK_MAX_HP[def.material];
      // Anchored / pillar stone is structural bedrock: it can be cracked and
      // shaken loose but never deleted, so cover can't be erased by ammo alone.
      const bedrock = def.material === 'stone' && (Boolean(def.anchored) || Boolean(def.pillarGroup));

      const startStatic = Boolean(def.anchored) || Boolean(def.pillarGroup);
      // Precise flat-faced box hitbox (1px minimal chamfer eliminates corner-rolling/overlap jitter)
      const sprite = this.matter.add.image(pos.x, pos.y, texKey, undefined, {
        isStatic: startStatic,
        friction,
        frictionStatic: def.material === 'ice' ? 0.04 : def.material === 'snow' ? 0.55 : 1.0,
        frictionAir: 0.02,
        restitution: 0.01,
        slop: 0.08,
        density,
        sleepThreshold: 55,
        chamfer: { radius: 1 },
        label: `block_${def.material}`,
      });
      sprite.setDisplaySize(BLOCK_SIZE, BLOCK_SIZE);
      sprite.setDepth(5);
      sprite.setCollisionCategory(this.catTerrain);
      sprite.setCollidesWith([
        this.catTerrain,
        this.catP1,
        this.catP2,
        this.catProj,
        this.catPickup,
      ]);

      const body = sprite.body as MatterJS.BodyType;
      if (!startStatic) {
        // High resting rotational inertia keeps flat-faced stacks plumb until impacted
        this.matter.body.setInertia(body, body.inertia * (def.bridgeGroup ? 1.5 : 4.5));
        if (!def.bridgeGroup) {
          sprite.setToSleep();
        }
      }

      const tb: TerrainBlock = {
        sprite,
        body,
        material: def.material,
        hp: maxHp,
        maxHp,
        damaged: false,
        pillarGroup: def.pillarGroup,
        joints: [],
        bedrock,
        destroyed: false,
      };
      this.blocks.push(tb);
      this.bodyToBlock.set(body.id, tb);
      gridMap.set(`${def.col}:${def.rowFromBottom}`, tb);
    }

    const linkedPairs = new Set<string>();
    const addUniqueJoint = (
      a: TerrainBlock,
      b: TerrainBlock,
      stiffness: number,
      damping: number,
      maxStretchPx: number
    ) => {
      if (a === b) return;
      const key =
        a.body.id < b.body.id ? `${a.body.id}:${b.body.id}` : `${b.body.id}:${a.body.id}`;
      if (linkedPairs.has(key)) return;
      linkedPairs.add(key);
      this.linkBlocks(a, b, BLOCK_SIZE, stiffness, damping, maxStretchPx);
    };

    for (const def of bp.blocks) {
      const cur = gridMap.get(`${def.col}:${def.rowFromBottom}`);
      if (!cur) continue;

      if (def.bridgeGroup) {
        const stretch = cur.material === 'ice' ? 14 : cur.material === 'stone' ? 20 : 18;
        const left = gridMap.get(`${def.col - 1}:${def.rowFromBottom}`);
        if (left) addUniqueJoint(left, cur, 0.86, 0.62, stretch);

        const right = gridMap.get(`${def.col + 1}:${def.rowFromBottom}`);
        if (right && !def.bridgeGroup.startsWith('strut_')) {
          const rightDef = bp.blocks.find(
            (b) => b.col === def.col + 1 && b.rowFromBottom === def.rowFromBottom
          );
          if (rightDef && !rightDef.bridgeGroup) {
            addUniqueJoint(cur, right, 0.86, 0.62, stretch);
          }
        }
        if (def.bridgeGroup.startsWith('strut_')) {
          const below = gridMap.get(`${def.col}:${def.rowFromBottom - 1}`);
          if (below) addUniqueJoint(below, cur, 0.88, 0.6, stretch);
          const above = gridMap.get(`${def.col}:${def.rowFromBottom + 1}`);
          if (above && above.sprite.x === cur.sprite.x) {
            const aboveDef = bp.blocks.find(
              (b) => b.col === def.col && b.rowFromBottom === def.rowFromBottom + 1
            );
            if (aboveDef && !aboveDef.bridgeGroup?.startsWith('strut_')) {
              addUniqueJoint(cur, above, 0.88, 0.6, stretch);
            }
          }
        }
        continue;
      }
    }
  }

  private linkBlocks(
    a: TerrainBlock,
    b: TerrainBlock,
    length: number,
    stiffness: number,
    damping: number,
    maxStretchPx = 14
  ): void {
    const c = this.matter.add.constraint(a.body, b.body, length, stiffness, { damping });
    const joint: StructuralJoint = {
      constraint: c,
      a,
      b,
      restLen: length,
      maxStretchPx,
      broken: false,
    };
    a.joints.push(joint);
    b.joints.push(joint);
    this.joints.push(joint);
  }

  private liftOutOfTerrain(fighter: Fighter): void {
    const body = fighter.body;
    for (let pass = 0; pass < 12; pass++) {
      const fb = body.bounds;
      let lift = 0;
      for (const b of this.blocks) {
        if (b.destroyed) continue;
        const bb = b.body.bounds;
        const overlaps =
          fb.max.x > bb.min.x && fb.min.x < bb.max.x && fb.max.y > bb.min.y && fb.min.y < bb.max.y;
        if (overlaps) lift = Math.max(lift, fb.max.y - bb.min.y);
      }
      if (lift <= 0.5) break;
      this.matter.body.setPosition(body, {
        x: body.position.x,
        y: body.position.y - lift - 2,
      });
      this.matter.body.setVelocity(body, { x: 0, y: 0 });
    }
  }

  private createFighter(id: 1 | 2, x: number, y: number, weaponId: WeaponId): Fighter {
    const texKey = id === 1 ? 'player1_body' : 'player2_body';
    const cat = id === 1 ? this.catP1 : this.catP2;
    const otherCat = id === 1 ? this.catP2 : this.catP1;

    const shadowSprite = this.add
      .image(x + 5, y + 6, texKey)
      .setDisplaySize(PLAYER_SIZE, PLAYER_SIZE)
      .setTint(0x000000)
      .setAlpha(0.28)
      .setDepth(14);

    const weaponWeight = WEAPON_SPECS[weaponId].weight;
    const energyProfile = deriveEnergyProfile(WEAPON_SPECS[weaponId]);
    // Tight 48x48 core hitbox (2x supersampled source is 104x104 -> 96x96 before 0.5 scale) with 1.5px chamfer
    const hitSide2x = (PLAYER_SIZE - 4) * 2;
    const bodySprite = this.matter.add.image(x, y, texKey, undefined, {
      shape: { type: 'rectangle', width: hitSide2x, height: hitSide2x },
      chamfer: { radius: 3 },
      density: 0.0032 * weaponWeight,
      friction: 0,
      frictionStatic: 0,
      frictionAir: 0.002,
      restitution: 0.01,
      slop: 0.05,
      sleepThreshold: Infinity, // Fighters never go to sleep
      label: `player_${id}`,
    });
    bodySprite.setDisplaySize(PLAYER_SIZE, PLAYER_SIZE);
    bodySprite.setDepth(16);
    bodySprite.setCollisionCategory(cat);
    bodySprite.setCollidesWith([this.catTerrain, otherCat, this.catProj, this.catPickup]);

    const body = bodySprite.body as MatterJS.BodyType;
    // Resist edge-rolling spin explosions while allowing subtle physical hit tilt
    this.matter.body.setInertia(body, body.inertia * 2.4);

    const hold = WEAPON_HOLD[weaponId];
    const weaponSprite = this.add
      .image(x, y, `weapon_${weaponId}`)
      .setOrigin(hold.x, hold.y)
      .setScale(this.weaponHoldScale(weaponId))
      .setDepth(18);
    const eyesSprite = this.add
      .image(x, y - 12, 'eyes_normal')
      .setScale(0.6)
      .setDepth(17);
    const auraSprite = this.add
      .image(x, y, 'aura_shield')
      .setDisplaySize(PLAYER_SIZE + 18, PLAYER_SIZE + 18)
      .setDepth(15)
      .setVisible(false);
    const flashSprite = this.add
      .image(x, y, 'circle_dot')
      .setDepth(32)
      .setVisible(false);
    const cageOverlay = this.add
      .image(x, y, 'proj_cage')
      .setDisplaySize(PLAYER_SIZE + 4, PLAYER_SIZE + 4)
      .setDepth(19)
      .setVisible(false);

    const startAimAngle = id === 1 ? 0 : Math.PI;
    return {
      id,
      bodySprite,
      body,
      shadowSprite,
      weaponSprite,
      eyesSprite,
      auraSprite,
      flashSprite,
      flashMs: 0,
      cageOverlay,
      weaponId,
      hp: PLAYER_MAX_HP,
      hpGhost: PLAYER_MAX_HP,
      facing: id === 1 ? 1 : -1,
      aimAngle: startAimAngle,
      aimState: {
        angle: startAimAngle,
        diagMemoryDir: 0,
        diagMemoryVert: 0,
        diagMemoryMs: 0,
      },
      energy: MAX_ENERGY,
      regenPerSec: energyProfile.regenPerSec,
      regenDelayMs: energyProfile.regenDelayMs,
      energyRegenDelayMs: 0,
      lowEnergyFlashMs: 0,
      dashCooldownMs: 0,
      dashActiveMs: 0,
      overdriveMs: 0,
      shieldMs: 0,
      burnMs: 0,
      burnTickMs: 0,
      bloom: 0,
      jetSeekMs: 0,
      cagedMs: 0,
      fireCooldownMs: 250,
      groundedFrames: 0,
      surfaceKind: 'solid',
      groundNormalY: -1,
      groundNormalX: 0,
      groundVx: 0,
      groundBlock: undefined,
      onSolidFloor: false,
      coyoteMs: 0,
      jumpHoldMs: 0,
      jumpBufferMs: 0,
      jumpLeaveMs: 0,
      knockbackMs: 0,
      blockImpactCooldownMs: 0,
      bodyBashCooldownMs: 0,
      airDragJitter: Phaser.Math.FloatBetween(-0.004, 0.01),
      prevVy: 0,
      squintMs: 0,
      blinkMs: 0,
      nextBlinkMs: Phaser.Math.Between(1800, 3600),
      jetActiveMs: 0,
      jetHitCooldownMs: 0,
      eyeState: 'normal',
      auraState: 'none',
      dead: false,
    };
  }

  /**
   * Recomputes the HUD layout from the visible viewport.
   *
   * The stage is letterboxed ("contain"), so on wide/tall windows the viewport is
   * larger than 1280x720. HUD elements are anchored to the *visible* corners and
   * sized as a fraction of the viewport, so nothing floats in the middle of the
   * screen and everything scales with the window.
   */
  private layoutUi(): void {
    const view = getWorldView(this);
    this.touch?.layout(view, this.cameras.main?.zoom ?? 1);
    const scale = Phaser.Math.Clamp(view.width / GAME_WIDTH, 0.85, 1.6);
    const margin = 16 * scale;
    const pad = Math.round(6 * scale);
    const barW = Phaser.Math.Clamp(Math.round(view.width * 0.235), 260, 640);
    const unit = barW / (GAME_WIDTH * 0.255);
    this.ui = {
      left: view.left,
      top: view.top,
      right: view.right,
      bottom: view.bottom,
      width: view.width,
      height: view.height,
      margin,
      barW,
      hpH: Math.round(26 * unit),
      energyH: Math.round(14 * unit),
      pad,
      scale,
    };

    if (this.p1ScoreText) {
      const stackW = barW + pad * 2;
      this.p1ScoreText.setScale(unit).setPosition(this.ui.left + margin + stackW + 74 * unit, this.ui.top + margin + 12 * unit);
      this.p2ScoreText.setScale(unit).setPosition(this.ui.right - margin - stackW - 74 * unit, this.ui.top + margin + 12 * unit);
    }
    if (this.p1WeaponName) {
      const labelY = this.ui.top + margin + this.ui.hpH + this.ui.energyH + pad * 3 + 12 * unit;
      const labelX1 = this.ui.left + margin + pad;
      const labelX2 = this.ui.right - margin - pad;
      this.p1WeaponName.setScale(unit).setPosition(labelX1, labelY);
      this.p1WeaponTag.setScale(unit).setPosition(labelX1, labelY + 14 * unit);
      this.p2WeaponName.setScale(unit).setPosition(labelX2, labelY);
      this.p2WeaponTag.setScale(unit).setPosition(labelX2, labelY + 14 * unit);
    }
    if (this.badgeContainer) {
      this.badgeContainer.setPosition(view.left + view.width / 2, view.top + 72 * scale);
      this.badgeContainer.setScale(scale);
    }
    if (this.buildStamp) {
      this.buildStamp
        .setPosition(view.left + view.width / 2, view.top + view.height - 6)
        .setScale(Phaser.Math.Clamp(scale * 0.85, 0.7, 1.2));
    }
    // Force a repaint with the new geometry.
    this.lastHudKey = '';
    this.drawHudIfDirty();
  }

  private setupHud(): void {
    this.hudGfx = this.add.graphics().setDepth(400);
    // Which build is on screen: makes a stale preview tab obvious at a glance.
    this.buildStamp = this.add
      .text(0, 0, `build ${__COMMIT__}`, {
        fontFamily: 'monospace',
        fontSize: '11px',
        color: '#bfe8e4',
      })
      .setOrigin(0.5, 1)
      .setAlpha(0.4)
      .setDepth(401);

    this.p1ScoreText = createPixelText(this, 0, 0, String(this.p1Score), {
      fontSize: 62,
      color: COLORS.P1_SCORE_HEX,
      shadowOffset: 4,
      strokeThickness: 7,
    }).setDepth(401);

    this.p2ScoreText = createPixelText(this, 0, 0, String(this.p2Score), {
      fontSize: 62,
      color: COLORS.P2_SCORE_HEX,
      shadowOffset: 4,
      strokeThickness: 7,
    }).setDepth(401);

    // Weapon identity readout: every weapon plays differently, so the HUD
    // spells out which mechanic the player is holding.
    const p1Spec = WEAPON_SPECS[this.p1.weaponId];
    const p2Spec = WEAPON_SPECS[this.p2.weaponId];
    this.p1WeaponName = createPixelText(this, 0, 0, p1Spec.name.toUpperCase(), {
      fontSize: 13,
      color: COLORS.P1_SCORE_HEX,
      shadowOffset: 2,
      strokeThickness: 4,
      originX: 0,
    }).setDepth(401);
    this.p2WeaponName = createPixelText(this, 0, 0, p2Spec.name.toUpperCase(), {
      fontSize: 13,
      color: COLORS.P2_SCORE_HEX,
      shadowOffset: 2,
      strokeThickness: 4,
      originX: 1,
    }).setDepth(401);
    // Tag line also shows this weapon's own recharge rate, because ammo
    // recovery is tuned per weapon rather than shared.
    const p1Tag = `${p1Spec.tagline}  \u00b7  REC ${deriveEnergyProfile(p1Spec).regenPerSec}/S`;
    const p2Tag = `${p2Spec.tagline}  \u00b7  REC ${deriveEnergyProfile(p2Spec).regenPerSec}/S`;
    this.p1WeaponTag = createPixelText(this, 0, 0, p1Tag, {
      fontSize: 10,
      color: '#ffd9b0',
      shadowOffset: 2,
      strokeThickness: 3,
      originX: 0,
    }).setDepth(401);
    this.p2WeaponTag = createPixelText(this, 0, 0, p2Tag, {
      fontSize: 10,
      color: '#ffd9b0',
      shadowOffset: 2,
      strokeThickness: 3,
      originX: 1,
    }).setDepth(401);

    // Match-start arena classification badge (Grounded vs Abyss)
    const isGrounded = this.blueprint.hasGroundFloor;
    const badgeColor = isGrounded ? COLORS.GRASS_TOP : COLORS.BURN_ORANGE;
    const badgeColorHex = isGrounded ? '#8CF58A' : '#FF9B4C';
    const badgeTitle = isGrounded ? '[ GROUNDED ARENA ]' : '[ NO GROUND \u00b7 ABYSS ]';
    const badgeSubtitle = isGrounded ? 'SOLID BEDROCK PLATFORM' : 'BOTTOM VOID \u00b7 FALLING IS FATAL';

    const badgeContainer = this.add.container(GAME_WIDTH / 2, 72).setDepth(410);
    const badgeBg = this.add.graphics();
    badgeBg.fillStyle(0x120e1e, 0.92);
    badgeBg.lineStyle(2, badgeColor, 1);
    badgeBg.strokeRect(-160, -18, 320, 36);
    badgeBg.fillRect(-160, -18, 320, 36);

    const titleText = createPixelText(this, 0, -4, badgeTitle, {
      fontSize: 16,
      color: badgeColorHex,
      strokeThickness: 3,
    }).setOrigin(0.5);

    const subText = createPixelText(this, 0, 9, badgeSubtitle, {
      fontSize: 9,
      color: '#CBD5E1',
      strokeThickness: 2,
    }).setOrigin(0.5);

    badgeContainer.add([badgeBg, titleText, subText]);
    this.badgeContainer = badgeContainer;

    this.tweens.add({
      targets: badgeContainer,
      alpha: { from: 1, to: 0 },
      delay: 2400,
      duration: 500,
      ease: 'Power2',
      onComplete: () => {
        if (this.badgeContainer === badgeContainer) this.badgeContainer = undefined;
        badgeContainer.destroy();
      },
    });

    // Keep the HUD glued to the viewport when the window changes shape.
    const onResize = () => this.layoutUi();
    this.scale.on('resize', onResize);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off('resize', onResize);
    });

    this.touch = new TouchControls(this);
    this.layoutUi();
  }

  private setupInput(): void {
    const kb = this.input.keyboard!;
    const KC = Phaser.Input.Keyboard.KeyCodes;
    kb.addCapture([
      KC.W,
      KC.A,
      KC.S,
      KC.D,
      KC.E,
      KC.R,
      KC.UP,
      KC.DOWN,
      KC.LEFT,
      KC.RIGHT,
      KC.O,
      KC.P,
      KC.SPACE,
    ]);
    this.keys = {
      p1Left: kb.addKey(KC.A),
      p1Right: kb.addKey(KC.D),
      p1Up: kb.addKey(KC.W),
      p1Down: kb.addKey(KC.S),
      p1Dash: kb.addKey(KC.E),
      p1Shoot: kb.addKey(KC.R),

      p2Left: kb.addKey(KC.LEFT),
      p2Right: kb.addKey(KC.RIGHT),
      p2Up: kb.addKey(KC.UP),
      p2Down: kb.addKey(KC.DOWN),
      p2Dash: kb.addKey(KC.O),
      p2Shoot: kb.addKey(KC.P),
    };

    kb.on('keydown-ESC', () => {
      sound.jump();
      transitionWithShutter(this, 'TitleScene');
    });

    this.onWindowBlur = () => {
      this.input.keyboard?.resetKeys();
    };
    this.onVisibilityChange = () => {
      if (document.hidden) this.input.keyboard?.resetKeys();
    };
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    kb.resetKeys();
  }

  private setupCollisions(): void {
    const stripFighterFriction = (pair: Phaser.Types.Physics.Matter.MatterCollisionPair) => {
      const a = pair.bodyA;
      const b = pair.bodyB;
      const aPlayer = a.label === 'player_1' || a.label === 'player_2';
      const bPlayer = b.label === 'player_1' || b.label === 'player_2';
      if (aPlayer || bPlayer) {
        const mutablePair = pair as unknown as { friction: number; frictionStatic: number };
        mutablePair.friction = 0;
        mutablePair.frictionStatic = 0;
      }
    };

    this.onCollisionActive = (event) => {
      for (const pair of event.pairs) {
        stripFighterFriction(pair);
        this.checkGroundContact(pair.bodyA, pair.bodyB, pair.collision.normal);
      }
    };
    this.onCollisionStart = (event) => {
      for (const pair of event.pairs) {
        stripFighterFriction(pair);
        this.checkGroundContact(pair.bodyA, pair.bodyB, pair.collision.normal, true);
        this.handlePairImpact(pair.bodyA, pair.bodyB);
      }
    };
    this.matter.world.on('collisionactive', this.onCollisionActive);
    this.matter.world.on('collisionstart', this.onCollisionStart);
  }

  private checkGroundContact(
    bodyA: MatterJS.BodyType,
    bodyB: MatterJS.BodyType,
    normal: { x: number; y: number },
    isStart = false
  ): void {
    const p1Body = this.p1.body;
    const p2Body = this.p2.body;

    const handleLanding = (
      f: Fighter,
      fBody: MatterJS.BodyType,
      other: MatterJS.BodyType,
      groundNX: number,
      groundNY: number
    ) => {
      if (f.jumpLeaveMs > 0) return;
      if (
        other.label.startsWith('proj_') ||
        other.label.startsWith('pickup_') ||
        other.label === 'wall' ||
        other.label === 'ceiling'
      ) {
        return;
      }
      // Precise Center-of-Mass horizontal footprint check: never grant ledge footing when CoM overhangs in empty air!
      if (other.label !== 'ground') {
        if (other.position.y <= fBody.position.y + PLAYER_SIZE * 0.42) return;
        if (Math.abs(fBody.position.x - other.position.x) > BLOCK_SIZE * 0.5 + 4) {
          return;
        }
      }

      const wasAirborne = f.coyoteMs <= 0 && f.groundedFrames <= 0;
      f.groundedFrames = 3;
      f.groundNormalY = groundNY;
      f.groundNormalX = groundNX;
      f.groundVx = other.isStatic ? 0 : other.velocity.x;
      f.onSolidFloor = other.label === 'ground';
      f.groundBlock = other.label === 'ground' ? undefined : this.bodyToBlock.get(other.id);
      if (other.label === 'block_ice') {
        f.surfaceKind = 'ice';
      } else if (other.label === 'block_snow') {
        f.surfaceKind = 'snow';
      } else {
        f.surfaceKind = 'solid';
      }
      const prevVy60 = f.prevVy;
      if (isStart && wasAirborne && prevVy60 > 8.2) {
        f.squintMs = Math.max(f.squintMs, 95);
        f.airDragJitter = Phaser.Math.FloatBetween(-0.004, 0.01);
        this.spawnBurst(
          f.bodySprite.x,
          f.bodySprite.y + PLAYER_SIZE * 0.45,
          other.label === 'block_snow' ? COLORS.SNOW_BASE : COLORS.WHITE,
          4
        );
        if (prevVy60 > 10.6) {
          sound.bounce();
          const block = this.bodyToBlock.get(other.id);
          if (block && !block.destroyed) {
            // Newton's 3rd Law: landing transfers weight-scaled downward impulse to supporting block
            const stompForce = 0.028 * WEAPON_SPECS[f.weaponId].weight * Math.min(1.8, prevVy60 / 11);
            if (!other.isStatic) {
              block.sprite.setAwake();
              this.tmpVec.x = 0;
              this.tmpVec.y = stompForce;
              this.matter.body.applyForce(other, other.position, this.tmpVec);
            }
            if (block.material === 'snow' || block.material === 'ice') {
              this.damageBlock(block, 5, 0, stompForce * 0.5);
            }
          }
        }
      }
    };

    // Matter.js Collision.normal points FROM bodyB TOWARD bodyA:
    // Require strong vertical component (|normal.y| > 0.68) so side/wall grazes never grant footing.
    if (bodyA === p1Body && normal.y < -0.68) {
      handleLanding(this.p1, p1Body, bodyB, normal.x, normal.y);
    } else if (bodyB === p1Body && normal.y > 0.68) {
      handleLanding(this.p1, p1Body, bodyA, -normal.x, -normal.y);
    }

    if (bodyA === p2Body && normal.y < -0.68) {
      handleLanding(this.p2, p2Body, bodyB, normal.x, normal.y);
    } else if (bodyB === p2Body && normal.y > 0.68) {
      handleLanding(this.p2, p2Body, bodyA, -normal.x, -normal.y);
    }
  }

  private handlePairImpact(bodyA: MatterJS.BodyType, bodyB: MatterJS.BodyType): void {
    this.checkPickupCollision(bodyA, bodyB);
    this.checkPickupCollision(bodyB, bodyA);
    this.checkProjectileCollision(bodyA, bodyB);
    this.checkProjectileCollision(bodyB, bodyA);
    this.checkBlockFighterImpact(bodyA, bodyB);
    this.checkBlockFighterImpact(bodyB, bodyA);
    this.checkWeightImpact(bodyA, bodyB);

    const p1Body = this.p1.body;
    const p2Body = this.p2.body;
    if ((bodyA === p1Body && bodyB === p2Body) || (bodyA === p2Body && bodyB === p1Body)) {
      let specialHit = false;
      if (this.p1.jetActiveMs > 0 && this.p1.jetHitCooldownMs <= 0) {
        this.p1.jetHitCooldownMs = 300;
        specialHit = true;
        const dx = this.p2.bodySprite.x - this.p1.bodySprite.x;
        const dy = this.p2.bodySprite.y - this.p1.bodySprite.y;
        const len = Math.hypot(dx, dy) || 1;
        const jetKb = WEAPON_SPECS.jet.knockback;
        this.applyHitToFighter(
          this.p2,
          WEAPON_SPECS.jet.damage,
          (dx / len) * jetKb,
          (dy / len) * jetKb * 0.65 - 0.02
        );
        sound.shotHeavy();
      } else if (this.p1.dashActiveMs > 0 && this.p1.jetHitCooldownMs <= 0) {
        this.p1.jetHitCooldownMs = 260;
        specialHit = true;
        const dx = this.p2.bodySprite.x - this.p1.bodySprite.x;
        const dy = this.p2.bodySprite.y - this.p1.bodySprite.y;
        const len = Math.hypot(dx, dy) || 1;
        this.applyHitToFighter(
          this.p2,
          0,
          (dx / len) * 0.058,
          (dy / len) * 0.032 - 0.015
        );
        sound.bounce();
      }

      if (this.p2.jetActiveMs > 0 && this.p2.jetHitCooldownMs <= 0) {
        this.p2.jetHitCooldownMs = 300;
        specialHit = true;
        const dx = this.p1.bodySprite.x - this.p2.bodySprite.x;
        const dy = this.p1.bodySprite.y - this.p2.bodySprite.y;
        const len = Math.hypot(dx, dy) || 1;
        const jetKb = WEAPON_SPECS.jet.knockback;
        this.applyHitToFighter(
          this.p1,
          WEAPON_SPECS.jet.damage,
          (dx / len) * jetKb,
          (dy / len) * jetKb * 0.65 - 0.02
        );
        sound.shotHeavy();
      } else if (this.p2.dashActiveMs > 0 && this.p2.jetHitCooldownMs <= 0) {
        this.p2.jetHitCooldownMs = 260;
        specialHit = true;
        const dx = this.p1.bodySprite.x - this.p2.bodySprite.x;
        const dy = this.p1.bodySprite.y - this.p2.bodySprite.y;
        const len = Math.hypot(dx, dy) || 1;
        this.applyHitToFighter(
          this.p1,
          0,
          (dx / len) * 0.058,
          (dy / len) * 0.032 - 0.015
        );
        sound.bounce();
      }

      // Prevent corner-graze angular spin & sky-catapulting between colliding fighters
      if (!specialHit) {
        // Law of Conservation of Momentum: elastic/Newtonian body bounce between colliding fighters
        const dx = p2Body.position.x - p1Body.position.x;
        const dy = p2Body.position.y - p1Body.position.y;
        const dist = Math.hypot(dx, dy) || 1;
        const nx = dx / dist;
        const ny = dy / dist;

        const fTransfer = computeNewtonianMomentumTransfer({
          m1: p1Body.mass,
          v1x: p1Body.velocity.x,
          v1y: p1Body.velocity.y,
          m2: p2Body.mass,
          v2x: p2Body.velocity.x,
          v2y: p2Body.velocity.y,
          normalX: nx,
          normalY: ny,
          restitution: 0.38,
          friction: 0.12,
        });

        if (fTransfer.impulse > 0.08) {
          // Matter velocities are 60 Hz-normalised px units; setVelocity keeps
          // the Verlet history consistent instead of double-scaling it.
          this.matter.body.setVelocity(p1Body, {
            x: fTransfer.v1xNext,
            y: fTransfer.v1yNext,
          });
          this.matter.body.setVelocity(p2Body, {
            x: fTransfer.v2xNext,
            y: fTransfer.v2yNext,
          });
        }

        const capVy = -7.5;
        this.matter.body.setAngularVelocity(p1Body, p1Body.angularVelocity * 0.2);
        this.matter.body.setAngularVelocity(p2Body, p2Body.angularVelocity * 0.2);
        if (p1Body.velocity.y < capVy && this.p1.knockbackMs <= 0) {
          this.tmpVec.x = p1Body.velocity.x;
          this.tmpVec.y = capVy;
          this.matter.body.setVelocity(p1Body, this.tmpVec);
        }
        if (p2Body.velocity.y < capVy && this.p2.knockbackMs <= 0) {
          this.tmpVec.x = p2Body.velocity.x;
          this.tmpVec.y = capVy;
          this.matter.body.setVelocity(p2Body, this.tmpVec);
        }
      }
    }
  }

  private checkBlockFighterImpact(
    fighterBody: MatterJS.BodyType,
    blockBody: MatterJS.BodyType
  ): void {
    const f = this.getFighterByBody(fighterBody);
    const tb = this.bodyToBlock.get(blockBody.id);
    if (!f || f.dead || !tb || tb.destroyed) return;

    const relVx60 = blockBody.velocity.x - fighterBody.velocity.x;
    const relVy60 = blockBody.velocity.y - fighterBody.velocity.y;
    const relSpeed60 = Math.hypot(relVx60, relVy60);

    // Dashing fighter bashes fragile/loose blocks
    if (f.dashActiveMs > 0 && relSpeed60 > 4.5) {
      const dx = tb.sprite.x - f.bodySprite.x;
      const dy = tb.sprite.y - f.bodySprite.y;
      const len = Math.hypot(dx, dy) || 1;
      const bashForce = 0.042 * WEAPON_SPECS[f.weaponId].weight;
      this.damageBlock(tb, 24, (dx / len) * bashForce, (dy / len) * bashForce);
      sound.bounce();
      return;
    }

    // 2D Newtonian Conservation of Momentum between fighter and loose/dynamic blocks.
    // Standing on a block top is a *support* contact, not a side impact: applying a
    // momentum swap there used to chop running speed every time a new block was
    // touched, which read as stuttering.
    const standingOnBlock = blockBody.bounds.min.y >= fighterBody.bounds.max.y - 10;
    if (!blockBody.isStatic && !standingOnBlock) {
      const dx = blockBody.position.x - fighterBody.position.x;
      const dy = blockBody.position.y - fighterBody.position.y;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = dx / dist;
      const ny = dy / dist;

      const mTransfer = computeNewtonianMomentumTransfer({
        m1: fighterBody.mass,
        v1x: fighterBody.velocity.x,
        v1y: fighterBody.velocity.y,
        m2: blockBody.mass,
        v2x: blockBody.velocity.x,
        v2y: blockBody.velocity.y,
        normalX: nx,
        normalY: ny,
        restitution: 0.32,
        friction: 0.15,
      });

      if (mTransfer.impulse > 0.05) {
        tb.sprite.setAwake();
        this.matter.body.setVelocity(fighterBody, {
          x: mTransfer.v1xNext,
          y: mTransfer.v1yNext,
        });
        this.matter.body.setVelocity(blockBody, {
          x: mTransfer.v2xNext,
          y: mTransfer.v2yNext,
        });

        if (mTransfer.impulse > 1.2) {
          sound.bounce();
        }
      }
    }

    // Fast-moving loose block impacts fighter with mass-scaled momentum
    if (!blockBody.isStatic && f.blockImpactCooldownMs <= 0) {
      const blockSpeed60 = Math.hypot(blockBody.velocity.x, blockBody.velocity.y);
      if (blockSpeed60 > 5.2 && relSpeed60 > 5.8) {
        f.blockImpactCooldownMs = 340;
        const impact = computeCollisionImpact(relSpeed60, blockBody.mass, fighterBody.mass);
        const nx = relVx60 / relSpeed60;
        const ny = relVy60 / relSpeed60;
        // Physics-only damage rule: whole blocks just shove fighters around.
        // Only a block that is already cracked (damage-prone) actually cuts HP.
        const chip = tb.damaged ? Math.round(impact.damage * 0.5) : 0;
        this.applyHitToFighter(
          f,
          chip,
          nx * impact.impulseScale,
          (ny - 0.12) * impact.impulseScale * 0.75
        );
        this.spawnBurst(f.bodySprite.x, f.bodySprite.y, COLORS.STONE_LIGHT, 5);
        sound.shotLight();
      }
    }
  }

  private checkPickupCollision(pickupBody: MatterJS.BodyType, other: MatterJS.BodyType): void {
    const pickup = this.bodyToPickup.get(pickupBody.id);
    if (!pickup || pickup.destroyed) return;
    const fighter = this.getFighterByBody(other);
    if (!fighter || fighter.dead) return;
    this.collectPickup(pickup, fighter);
  }

  private collectPickup(pickup: PickupEntity, fighter: Fighter): void {
    if (pickup.destroyed || fighter.dead) return;
    pickup.destroyed = true;
    sound.pickup();
    if (pickup.type === 'shield') {
      fighter.shieldMs = SHIELD_DURATION_MS;
      this.spawnBurst(pickup.sprite.x, pickup.sprite.y, COLORS.SHIELD_CYAN, 8);
    } else if (pickup.type === 'energy') {
      fighter.overdriveMs = OVERDRIVE_DURATION_MS;
      fighter.energy = MAX_ENERGY;
      fighter.energyRegenDelayMs = 0;
      this.spawnBurst(pickup.sprite.x, pickup.sprite.y, COLORS.ENERGY_YELLOW, 8);
    } else {
      fighter.hp = Math.min(PLAYER_MAX_HP, fighter.hp + 55);
      fighter.hpGhost = Math.max(fighter.hpGhost, fighter.hp);
      this.spawnBurst(pickup.sprite.x, pickup.sprite.y, 0x2ad943, 8);
    }
    this.bodyToPickup.delete((pickup.sprite.body as MatterJS.BodyType).id);
    pickup.sprite.destroy();
  }

  /**
   * Weight transfer between solids.
   *
   * A structure only holds while its supports do. When a heavy body (a falling
   * slab, a shoved piano, a rolling boulder) lands on another block, the block
   * underneath takes damage in proportion to the momentum it absorbed, so
   * towers and bridges collapse under their own load instead of hanging in the
   * air once something gives way.
   */
  private checkWeightImpact(bodyA: MatterJS.BodyType, bodyB: MatterJS.BodyType): void {
    const blockA = this.bodyToBlock.get(bodyA.id);
    const blockB = this.bodyToBlock.get(bodyB.id);
    const projA = this.bodyToProj.get(bodyA.id);
    const projB = this.bodyToProj.get(bodyB.id);

    const squash = (
      target: TerrainBlock,
      other: MatterJS.BodyType,
      otherSpeed: number,
      otherMass: number
    ) => {
      if (target.destroyed || target.bedrock) return;
      if (otherSpeed < 5.2) return;
      const dropPx = Math.max(0, other.position.y - target.body.position.y);
      const damage = computeWeightSquash({
        material: target.material,
        mass: otherMass,
        impactSpeed: otherSpeed,
        dropPx,
      });
      if (damage < 1) return;
      const dx = other.position.x - target.body.position.x;
      const dy = other.position.y - target.body.position.y;
      const len = Math.hypot(dx, dy) || 1;
      this.damageBlock(target, damage, (dx / len) * 0.006, (dy / len) * 0.006);
    };

    if (blockA && blockB) {
      // Slab on slab: the lower/less-supported board takes the load.
      const lower = blockA.body.position.y >= blockB.body.position.y ? blockA : blockB;
      const upper = lower === blockA ? blockB : blockA;
      squash(lower, upper.body, Math.abs(upper.body.velocity.y), upper.body.mass);
      return;
    }
    if (blockA && projB && projB.heavy) {
      squash(blockA, bodyB, Math.hypot(bodyB.velocity.x, bodyB.velocity.y), bodyB.mass);
      return;
    }
    if (blockB && projA && projA.heavy) {
      squash(blockB, bodyA, Math.hypot(bodyA.velocity.x, bodyA.velocity.y), bodyA.mass);
    }
  }

  private checkProjectileCollision(projBody: MatterJS.BodyType, other: MatterJS.BodyType): void {
    const proj = this.bodyToProj.get(projBody.id);
    if (!proj || proj.destroyed) return;

    const hitFighter = this.getFighterByBody(other);
    const hitBlock = this.bodyToBlock.get(other.id);

    if (hitFighter && !hitFighter.dead) {
      // Your own round never hurts you: the game knows whose bullet it is.
      // (A thrown piano can still shove you around - it just cannot kill you.)
      if (hitFighter.id === proj.ownerId) return;
      const speed60 = Math.hypot(projBody.velocity.x, projBody.velocity.y);
      if ((proj.kind === 'boulder' || proj.kind === 'piano') && speed60 < 3.5) {
        return;
      }

      // Rail rounds punch straight through a body and keep going.
      if (proj.pierceLeft > 0) {
        if (proj.hitIds.has(other.id)) return;
        proj.hitIds.add(other.id);
        proj.pierceLeft -= 1;
        const px = speed60 > 0.1 ? projBody.velocity.x / speed60 : 1;
        const py = speed60 > 0.1 ? projBody.velocity.y / speed60 : -0.2;
        this.applyHitToFighter(
          hitFighter,
          proj.damage,
          px * proj.knockback,
          (py - 0.25) * proj.knockback
        );
        this.spawnBurst(proj.sprite.x, proj.sprite.y, 0xffe442, 5);
        return;
      }

      const dirX = projBody.velocity.x >= 0 ? 1 : -1;
      const vxNorm = speed60 > 0.1 ? projBody.velocity.x / speed60 : dirX;
      const vyNorm = speed60 > 0.1 ? projBody.velocity.y / speed60 : -0.2;

      if (proj.kind === 'rocket') {
        this.detonateRocket(proj);
        return;
      }

      if (proj.kind === 'cage') {
        hitFighter.cagedMs = CAGE_DURATION_MS;
      }

      this.applyHitToFighter(
        hitFighter,
        proj.damage,
        vxNorm * proj.knockback,
        (vyNorm - 0.25) * proj.knockback
      );

      if (proj.kind === 'plasma') {
        sound.bounce();
        proj.armDelayMs = 180;
        return;
      }
      if (proj.kind === 'boulder' || proj.kind === 'piano') {
        sound.shotHeavy();
        proj.armDelayMs = 350;
        return;
      }
      this.destroyProjectile(proj);
      return;
    }

    if (hitBlock && !hitBlock.destroyed) {
      if (proj.kind === 'rocket') {
        this.detonateRocket(proj);
        return;
      }
      // Rail rounds drill through cover without stopping.
      if (proj.pierceLeft > 0) {
        if (proj.hitIds.has(other.id)) return;
        proj.hitIds.add(other.id);
        proj.pierceLeft -= 1;
        this.damageBlock(
          hitBlock,
          34,
          projBody.velocity.x * 0.004,
          projBody.velocity.y * 0.004
        );
        this.spawnBurst(proj.sprite.x, proj.sprite.y, 0xffe442, 5);
        return;
      }
      if (proj.kind === 'plasma') {
        sound.bounce();
        this.damageBlock(
          hitBlock,
          11,
          (projBody.velocity.x) * 0.004,
          (projBody.velocity.y) * 0.004
        );
        this.chargeRicochet(proj);
        return;
      }
      if (proj.kind === 'boulder' || proj.kind === 'piano') {
        const speed60 = Math.hypot(projBody.velocity.x, projBody.velocity.y);
        if (speed60 > 4.5) {
          this.damageBlock(
            hitBlock,
            proj.kind === 'piano' ? 38 : 22,
            (projBody.velocity.x) * 0.006,
            (projBody.velocity.y) * 0.006
          );
        }
        return;
      }
      const blockDmg = proj.kind === 'sniper' ? 32 : proj.kind === 'handgun' ? 16 : 9;
      this.damageBlock(
        hitBlock,
        blockDmg,
        (projBody.velocity.x) * 0.0035,
        (projBody.velocity.y) * 0.0035
      );
      this.spawnBurst(
        proj.sprite.x,
        proj.sprite.y,
        proj.kind === 'smg' ? COLORS.SHIELD_CYAN : 0xffe442,
        4
      );
      this.destroyProjectile(proj);
      return;
    }

    const otherProj = this.bodyToProj.get(other.id);
    if (otherProj && !otherProj.destroyed && otherProj !== proj) {
      if (proj.kind === 'rocket') {
        this.detonateRocket(proj);
        return;
      }
      if (otherProj.kind === 'rocket') {
        this.detonateRocket(otherProj);
        return;
      }
      const projHeavy =
        proj.kind === 'boulder' ||
        proj.kind === 'piano' ||
        proj.kind === 'cage' ||
        proj.kind === 'plasma';
      const otherHeavy =
        otherProj.kind === 'boulder' ||
        otherProj.kind === 'piano' ||
        otherProj.kind === 'cage' ||
        otherProj.kind === 'plasma';

      if (projHeavy && otherHeavy) {
        sound.bounce();
        this.spawnBurst(
          (proj.sprite.x + otherProj.sprite.x) * 0.5,
          (proj.sprite.y + otherProj.sprite.y) * 0.5,
          COLORS.WHITE,
          5
        );
        return;
      }
      if (!projHeavy && otherHeavy) {
        this.spawnBurst(proj.sprite.x, proj.sprite.y, 0xffe442, 4);
        this.destroyProjectile(proj);
        return;
      }
    }

    if (other.label === 'wall' || other.label === 'ceiling' || other.label === 'ground') {
      if (proj.kind === 'rocket') {
        this.detonateRocket(proj);
      } else if (proj.kind === 'plasma' || proj.kind === 'boulder' || proj.kind === 'piano' || proj.kind === 'cage') {
        if (proj.kind === 'plasma') {
          sound.bounce();
          this.chargeRicochet(proj);
        }
      } else {
        this.spawnBurst(
          proj.sprite.x,
          proj.sprite.y,
          proj.kind === 'smg' ? COLORS.SHIELD_CYAN : 0xffe442,
          4
        );
        this.destroyProjectile(proj);
      }
    }
  }

  private getFighterByBody(body: MatterJS.BodyType): Fighter | null {
    if (body === (this.p1.bodySprite.body as MatterJS.BodyType)) return this.p1;
    if (body === (this.p2.bodySprite.body as MatterJS.BodyType)) return this.p2;
    return null;
  }

  private applyHitToFighter(
    fighter: Fighter,
    baseDamage: number,
    impulseX: number,
    impulseY: number
  ): void {
    if (fighter.dead) return;
    const rawMag = Math.hypot(impulseX, impulseY);
    const { damage: rawDamage, knockback } = computeDamageAndKnockback(
      baseDamage,
      rawMag,
      fighter.shieldMs > 0
    );
    // `baseDamage === 0` is a pure shove (terrain, body checks): never chip HP.
    const damage = baseDamage > 0 ? rawDamage : 0;
    const weightResist = 1 / Math.pow(WEAPON_SPECS[fighter.weaponId].weight, 0.7);
    const scale = (rawMag > 0 ? knockback / rawMag : 1) * weightResist;

    fighter.hp = Math.max(0, fighter.hp - damage);
    fighter.squintMs = 220;
    fighter.knockbackMs = Math.max(
      fighter.knockbackMs,
      Math.min(340, Math.max(120, Math.round(rawMag * 2800)))
    );
    const body = fighter.body;
    const ix = impulseX * scale;
    const iy = impulseY * scale;
    const vx60 = body.velocity.x;
    const vy60 = body.velocity.y;
    const nextVx60 = Math.max(-MOVE.maxMomentum, Math.min(MOVE.maxMomentum, vx60 + ix * 84));
    const lift = vy60 < -5.5 ? 0 : -0.75 * weightResist;
    const nextVy60 = Math.max(-14.0, Math.min(17.5, vy60 + iy * 84 + lift));
    this.matter.body.setVelocity(body, { x: nextVx60, y: nextVy60 });
    this.matter.body.setAngularVelocity(
      body,
      Math.max(
        -0.08 * STEP_VEL_SCALE,
        Math.min(
          0.08 * STEP_VEL_SCALE,
          body.angularVelocity * 0.5 + (impulseX >= 0 ? 0.05 : -0.05) * STEP_VEL_SCALE
        )
      )
    );

    if (baseDamage >= 25) {
      this.hitstopMs = 45;
      this.cameras.main.shake(110, 0.008);
    }
  }

  private damageBlock(
    tb: TerrainBlock,
    damage: number,
    impulseX = 0,
    impulseY = 0
  ): void {
    if (tb.destroyed) return;
    tb.hp -= damage;

    const body = tb.body;
    if (!body.isStatic) {
      tb.sprite.setAwake();
      if (impulseX !== 0 || impulseY !== 0) {
        this.tmpVec.x = impulseX;
        this.tmpVec.y = impulseY;
        this.matter.body.applyForce(body, body.position, this.tmpVec);
      }
    }

    if (tb.bedrock) {
      // Only cosmetic damage: bedrock keeps its body, it just shakes.
      if (!tb.damaged && tb.hp <= tb.maxHp * BLOCK_CRACK_RATIO) {
        tb.damaged = true;
        tb.sprite.setTint(0xd8d2c6);
      }
      tb.hp = Math.max(tb.hp, 1);
      return;
    }

    if ((tb.material === 'ice' || tb.material === 'snow') && tb.hp <= tb.maxHp * BLOCK_CRACK_RATIO) {
      if (body.isStatic) {
        this.matter.body.setStatic(body, false);
        this.matter.body.setInertia(body, body.inertia * 1.35);
      }
      tb.sprite.setAwake();
      this.breakBlockConstraints(tb);
    }

    if (tb.material === 'stone' && !tb.damaged && tb.hp <= tb.maxHp * BLOCK_CRACK_RATIO) {
      tb.damaged = true;
      tb.sprite.setTexture('block_stone_damaged');
      if (body.isStatic) {
        this.matter.body.setStatic(body, false);
        this.matter.body.setInertia(body, body.inertia * 1.35);
      }
      tb.sprite.setAwake();
    }

    if (tb.hp <= 0) {
      this.destroyBlock(tb);
    }
  }

  private breakBlockConstraints(tb: TerrainBlock): void {
    for (let i = 0; i < tb.joints.length; i++) {
      const j = tb.joints[i];
      if (!j.broken) {
        j.broken = true;
        this.matter.world.removeConstraint(j.constraint);
      }
    }
    tb.joints.length = 0;
  }

  private updateBlockJoints(): void {
    for (let i = this.joints.length - 1; i >= 0; i--) {
      const j = this.joints[i];
      if (j.broken || j.a.destroyed || j.b.destroyed) {
        if (!j.broken) {
          j.broken = true;
          this.matter.world.removeConstraint(j.constraint);
        }
        const last = this.joints.length - 1;
        if (i !== last) this.joints[i] = this.joints[last];
        this.joints.pop();
        continue;
      }

      if (j.a.body.isSleeping && j.b.body.isSleeping) continue;
      const stress = computeJointStress(
        j.a.body.position.x,
        j.a.body.position.y,
        j.b.body.position.x,
        j.b.body.position.y,
        j.restLen,
        j.maxStretchPx
      );
      if (stress.snapped) {
        j.broken = true;
        this.matter.world.removeConstraint(j.constraint);
        j.a.sprite.setAwake();
        j.b.sprite.setAwake();
        this.spawnBurst(
          (j.a.body.position.x + j.b.body.position.x) * 0.5,
          (j.a.body.position.y + j.b.body.position.y) * 0.5,
          COLORS.WHITE,
          3
        );
        const last = this.joints.length - 1;
        if (i !== last) this.joints[i] = this.joints[last];
        this.joints.pop();
      }
    }
  }

  private destroyBlock(tb: TerrainBlock): void {
    if (tb.destroyed) return;
    tb.destroyed = true;
    this.bodyToBlock.delete(tb.body.id);
    this.breakBlockConstraints(tb);

    if (tb.pillarGroup) {
      for (let i = 0; i < this.blocks.length; i++) {
        const other = this.blocks[i];
        if (!other.destroyed && other.pillarGroup === tb.pillarGroup && other.sprite.y <= tb.sprite.y) {
          const ob = other.body;
          if (ob.isStatic) {
            this.matter.body.setStatic(ob, false);
            this.matter.body.setInertia(ob, ob.inertia * 1.35);
          }
          other.sprite.setAwake();
        }
      }
    }

    const color =
      tb.material === 'wood'
        ? COLORS.WOOD_BASE
        : tb.material === 'ice'
          ? COLORS.ICE_BASE
          : tb.material === 'snow'
            ? COLORS.SNOW_BASE
            : COLORS.STONE_DAMAGED_BASE;
    this.spawnBurst(tb.sprite.x, tb.sprite.y, color, 8);
    this.matter.world.remove(tb.body);
    tb.sprite.destroy();
  }

  private isShieldedByStoneCover(ax: number, ay: number, bx: number, by: number): boolean {
    const halfStone = BLOCK_SIZE * 0.48;
    for (let i = 0; i < this.blocks.length; i++) {
      const tb = this.blocks[i];
      if (tb.destroyed || tb.material !== 'stone') continue;
      if (segmentIntersectsAABB(ax, ay, bx, by, tb.sprite.x, tb.sprite.y, halfStone, halfStone) !== null) {
        return true;
      }
    }
    return false;
  }

  private detonateRocket(proj: Projectile): void {
    if (proj.destroyed) return;
    const ex = proj.sprite.x;
    const ey = proj.sprite.y;
    this.destroyProjectile(proj);
    sound.explosion();
    this.cameras.main.shake(180, 0.013);
    this.hitstopMs = 50;

    this.spawnBurst(ex, ey, COLORS.BURN_ORANGE, 14);
    this.spawnBurst(ex, ey, COLORS.ENERGY_YELLOW, 8);

    const blastRadius = 135;
    for (let i = this.blocks.length - 1; i >= 0; i--) {
      const tb = this.blocks[i];
      if (tb.destroyed) continue;
      const dx = tb.sprite.x - ex;
      const dy = tb.sprite.y - ey;
      if (Math.abs(dx) > blastRadius || Math.abs(dy) > blastRadius) continue;
      const dist = Math.hypot(dx, dy);
      if (dist < blastRadius) {
        const falloff = 1 - dist / blastRadius;
        if (tb.material === 'wood' || tb.material === 'ice') {
          this.breakBlockConstraints(tb);
        }
        const nx = dist > 1 ? dx / dist : 0;
        const ny = dist > 1 ? dy / dist : -1;
        this.damageBlock(tb, 62 * falloff, nx * 0.08 * falloff, ny * 0.08 * falloff);
      }
    }

    for (const f of [this.p1, this.p2]) {
      // The shooter walks out of their own blast: rockets cannot suicide you.
      if (f.dead || f.id === proj.ownerId) continue;
      const dx = f.bodySprite.x - ex;
      const dy = f.bodySprite.y - ey;
      const dist = Math.hypot(dx, dy);
      if (dist < blastRadius + 20) {
        const coverMod = this.isShieldedByStoneCover(ex, ey, f.bodySprite.x, f.bodySprite.y)
          ? 0.4
          : 1;
        const falloff = Math.max(0.25, 1 - dist / (blastRadius + 20)) * coverMod;
        const nx = dist > 1 ? dx / dist : 0;
        const ny = dist > 1 ? dy / dist : -1;
        this.applyHitToFighter(
          f,
          Math.round(WEAPON_SPECS.rocket.damage * falloff),
          nx * 0.105 * falloff,
          (ny - 0.3) * 0.105 * falloff
        );
      }
    }
  }

  private destroyProjectile(proj: Projectile): void {
    if (proj.destroyed) return;
    proj.destroyed = true;
    const body = proj.sprite.body as MatterJS.BodyType;
    this.bodyToProj.delete(body.id);
    proj.sprite.destroy();
  }

  public update(_time: number, rawDelta: number): void {
    this.fpsFrameCount++;
    this.fpsSampleMs += rawDelta;
    if (this.fpsSampleMs >= 500) {
      this.currentFps = (this.fpsFrameCount * 1000) / this.fpsSampleMs;
      this.fpsFrameCount = 0;
      this.fpsSampleMs = 0;
    }

    const dtMs = Math.min(rawDelta, 50);
    if (this.hitstopMs > 0) {
      this.hitstopMs -= dtMs;
      this.updateParticles(dtMs / 1000);
      this.syncBodyDataset();
      return;
    }

    const timeScale = this.koSlowMoMs > 0 ? 0.45 : 1;
    if (this.koSlowMoMs > 0) this.koSlowMoMs = Math.max(0, this.koSlowMoMs - dtMs);
    const simDtMs = dtMs * timeScale;
    const dtSec = simDtMs / 1000;

    // Latch edge-triggered presses so sub-11ms render frames (120/144Hz) never drop inputs
    if (Phaser.Input.Keyboard.JustDown(this.keys.p1Up)) this.latchP1.upJust = true;
    if (Phaser.Input.Keyboard.JustDown(this.keys.p1Dash)) this.latchP1.dashJust = true;
    if (Phaser.Input.Keyboard.JustDown(this.keys.p1Shoot)) this.latchP1.shootJust = true;
    if (Phaser.Input.Keyboard.JustDown(this.keys.p2Up)) this.latchP2.upJust = true;
    if (Phaser.Input.Keyboard.JustDown(this.keys.p2Dash)) this.latchP2.dashJust = true;
    if (Phaser.Input.Keyboard.JustDown(this.keys.p2Shoot)) this.latchP2.shootJust = true;

    // Keyboard and touch are merged into one virtual controller per fighter, so
    // the physics loop never has to know which one is being used.
    const touchEdges = this.touch?.consumeEdges();
    if (touchEdges) {
      if (touchEdges.p1.up) this.latchP1.upJust = true;
      if (touchEdges.p1.dash) this.latchP1.dashJust = true;
      if (touchEdges.p1.fire) this.latchP1.shootJust = true;
      if (touchEdges.p2.up) this.latchP2.upJust = true;
      if (touchEdges.p2.dash) this.latchP2.dashJust = true;
      if (touchEdges.p2.fire) this.latchP2.shootJust = true;
    }
    const t1 = this.touch?.p1;
    const t2 = this.touch?.p2;
    const p1Held = {
      left: this.keys.p1Left.isDown || t1?.left === true,
      right: this.keys.p1Right.isDown || t1?.right === true,
      up: this.keys.p1Up.isDown || t1?.up === true,
      down: this.keys.p1Down.isDown || t1?.down === true,
      shootHeld: this.keys.p1Shoot.isDown || t1?.fire === true,
    };
    const p2Held = {
      left: this.keys.p2Left.isDown || t2?.left === true,
      right: this.keys.p2Right.isDown || t2?.right === true,
      up: this.keys.p2Up.isDown || t2?.up === true,
      down: this.keys.p2Down.isDown || t2?.down === true,
      shootHeld: this.keys.p2Shoot.isDown || t2?.fire === true,
    };

    // Fixed 90Hz Matter.js accumulator (up to 4 substeps) so fighter control & gravity stay locked together
    this.physicsAccumMs += simDtMs;
    let steps = 0;
    while (this.physicsAccumMs >= FIXED_STEP_MS && steps < 4) {
      this.windState = computeWindStep(
        this.windState,
        FIXED_STEP_MS,
        this.blueprint.hasSnowWeather ? 0.45 : 0.18
      );
      this.stepFighterPhysics(this.p1, FIXED_STEP_MS, {
        ...p1Held,
        upJust: this.latchP1.upJust,
        dashJust: this.latchP1.dashJust,
        shootJust: this.latchP1.shootJust,
      });
      this.stepFighterPhysics(this.p2, FIXED_STEP_MS, {
        ...p2Held,
        upJust: this.latchP2.upJust,
        dashJust: this.latchP2.dashJust,
        shootJust: this.latchP2.shootJust,
      });
      this.latchP1.upJust = false;
      this.latchP1.dashJust = false;
      this.latchP1.shootJust = false;
      this.latchP2.upJust = false;
      this.latchP2.dashJust = false;
      this.latchP2.shootJust = false;

      this.applyProjectileGravity();
      this.matter.world.step(FIXED_STEP_MS);
      this.applyThrustSteering(this.p1, FIXED_STEP_MS);
      this.applyThrustSteering(this.p2, FIXED_STEP_MS);
      this.resolvePhasing(this.p1);
      this.resolvePhasing(this.p2);
      this.updateBlockJoints();
      this.physicsAccumMs -= FIXED_STEP_MS;
      steps++;
    }
    if (this.physicsAccumMs > FIXED_STEP_MS * 2) {
      this.physicsAccumMs = FIXED_STEP_MS;
    }

    this.syncFighterVisuals(this.p1, simDtMs);
    this.syncFighterVisuals(this.p2, simDtMs);

    this.sweepFallenBlocks();
    this.updateProjectiles(simDtMs);
    this.updateFlames(simDtMs, dtSec);
    this.updatePickups(simDtMs);
    this.updateParticles(dtSec);
    this.updateBeam(simDtMs);
    this.updateWeather(dtSec);
    this.drawAimIndicator();
    this.drawHudIfDirty();
    this.syncBodyDataset();

    if (!this.roundEnded) {
      const outcome = checkRoundOutcome(
        this.p1.hp,
        this.p1.bodySprite.y,
        this.p2.hp,
        this.p2.bodySprite.y
      );
      if (outcome !== 'none') {
        this.handleRoundEnd(outcome);
      }
    }
  }

  private sweepFallenBlocks(): void {
    for (let i = this.blocks.length - 1; i >= 0; i--) {
      const tb = this.blocks[i];
      if (tb.destroyed || tb.sprite.y > GAME_HEIGHT + 120) {
        if (!tb.destroyed) {
          tb.destroyed = true;
          this.bodyToBlock.delete((tb.sprite.body as MatterJS.BodyType).id);
          this.breakBlockConstraints(tb);
          this.matter.world.remove(tb.body);
          tb.sprite.destroy();
        }
        // O(1) swap-pop
        const last = this.blocks.length - 1;
        if (i !== last) this.blocks[i] = this.blocks[last];
        this.blocks.pop();
      }
    }
  }

  /**
   * Geometry-based footing probe.
   *
   * Matter contact normals flicker while running across a row of separate
   * blocks (each seam is a fresh contact), which used to drop jumps and make
   * fighters stutter. Probing the actual block tops under the fighter's AABB is
   * stable: it reports the support span for centre-of-mass edge checks and the
   * surface material in one pass.
   */
  private probeSupport(body: MatterJS.BodyType): {
    found: boolean;
    onFloor: boolean;
    minX: number;
    maxX: number;
    topY: number;
    block?: TerrainBlock;
    surface: SurfaceKind;
  } {
    const feetY = body.bounds.max.y;
    const cx = body.position.x;
    const half = BLOCK_SIZE * 0.5;
    let minX = Infinity;
    let maxX = -Infinity;
    let topY = Infinity;
    let best: TerrainBlock | undefined;

    for (let i = 0; i < this.blocks.length; i++) {
      const tb = this.blocks[i];
      if (tb.destroyed) continue;
      const bb = tb.body.bounds;
      // Cheap AABB reject before the exact (rotation-aware) surface test.
      if (feetY < bb.min.y - 8 || feetY > bb.max.y) continue;
      if (cx < bb.min.x - half || cx > bb.max.x + half) continue;

      // Work in the block's local frame so tilted planks (bridge decks, slopes)
      // report their real top face instead of an inflated AABB top.
      const cos = Math.cos(tb.body.angle);
      const sin = Math.sin(tb.body.angle);
      const dx = cx - tb.body.position.x;
      const dy = feetY - tb.body.position.y;
      const localX = cos * dx + sin * dy;
      const localY = -sin * dx + cos * dy;
      // A real footprint overlap (not a corner graze) keeps seams continuous:
      // while crossing from one block to the next both tops qualify.
      const overlapX =
        Math.min(body.bounds.max.x, bb.max.x) - Math.max(body.bounds.min.x, bb.min.x);
      if (overlapX < 6 || Math.abs(localX) > half + 6) continue;
      // Feet on (or a hair inside) the top face, which sits at localY = -half.
      if (localY < -half - 5.5 || localY > -half + 6) continue;

      // Horizontal span of the top face for centre-of-mass edge checks.
      const topLeftX = tb.body.position.x + cos * -half - sin * -half;
      const topRightX = tb.body.position.x + cos * half - sin * -half;
      const loX = Math.min(topLeftX, topRightX);
      const hiX = Math.max(topLeftX, topRightX);
      if (loX < minX) minX = loX;
      if (hiX > maxX) maxX = hiX;
      if (bb.min.y < topY) {
        topY = bb.min.y;
        best = tb;
      }
    }

    let found = best !== undefined;
    let onFloor = false;
    if (!found && this.blueprint.hasGroundFloor) {
      const groundTop = GAME_HEIGHT - GROUND_HEIGHT;
      if (Math.abs(feetY - groundTop) <= 4) {
        found = true;
        onFloor = true;
        topY = groundTop;
        minX = 0;
        maxX = GAME_WIDTH;
      }
    }

    const surface: SurfaceKind = best
      ? best.material === 'ice'
        ? 'ice'
        : best.material === 'snow'
          ? 'snow'
          : 'solid'
      : 'solid';

    return { found, onFloor, minX, maxX, topY, block: best, surface };
  }

  /** Horizontal wall probe used for wall-slides/wall-jumps and wall-sticking. */
  private probeWallContact(body: MatterJS.BodyType, dir: number): -1 | 0 | 1 {
    if (dir === 0) return 0;
    const b = body.bounds;
    if (dir < 0 && b.min.x <= PLAYER_SIZE * 0.5 + 5) return -1;
    if (dir > 0 && b.max.x >= GAME_WIDTH - PLAYER_SIZE * 0.5 - 5) return 1;

    for (let i = 0; i < this.blocks.length; i++) {
      const tb = this.blocks[i];
      if (tb.destroyed) continue;
      const bb = tb.body.bounds;
      const overlapY = Math.min(b.max.y, bb.max.y) - Math.max(b.min.y, bb.min.y);
      if (overlapY < 14) continue;
      if (dir > 0 && bb.min.x >= b.max.x - 2 && bb.min.x - b.max.x <= MOVE.wallDetectPx) return 1;
      if (dir < 0 && bb.max.x <= b.min.x + 2 && b.min.x - bb.max.x <= MOVE.wallDetectPx) return -1;
    }
    return 0;
  }

  /** Writes a 60 Hz-normalised horizontal velocity into Matter's Verlet history. */
  private setFighterVx(body: MatterJS.BodyType, units: number): void {
    body.positionPrev.x = body.position.x - units * STEP_VEL_SCALE;
    body.velocity.x = units;
    body.speed = Math.hypot(body.velocity.x, body.velocity.y);
  }

  /** Converts an extra acceleration (u/s²) into the force Matter needs per step. */
  private applyExtraGravity(body: MatterJS.BodyType, accelUnitsPerSec2: number): void {
    if (accelUnitsPerSec2 <= 0) return;
    const stepMs = 1000 / PHYSICS_HZ;
    const dispPerStep = (accelUnitsPerSec2 / PHYSICS_HZ) * STEP_VEL_SCALE;
    this.tmpVec.x = 0;
    this.tmpVec.y = (dispPerStep * body.mass) / (stepMs * stepMs);
    this.matter.body.applyForce(body, body.position, this.tmpVec);
  }

  private stepFighterPhysics(
    f: Fighter,
    dtMs: number,
    input: {
      left: boolean;
      right: boolean;
      up: boolean;
      upJust: boolean;
      down: boolean;
      dashJust: boolean;
      shootHeld: boolean;
      shootJust: boolean;
    }
  ): void {
    const body = f.body;
    f.prevVy = body.velocity.y;

    // Failsafe clamp against invisible side barriers so recoil/dash never tunnels off-screen
    const minX = PLAYER_SIZE * 0.5 + 2;
    const maxX = GAME_WIDTH - PLAYER_SIZE * 0.5 - 2;
    if (body.position.x < minX) {
      this.tmpVec.x = minX;
      this.tmpVec.y = body.position.y;
      this.matter.body.setPosition(body, this.tmpVec);
      if (body.velocity.x < 0) {
        this.setFighterVx(body, f.knockbackMs > 0 ? -body.velocity.x * 0.28 : 0);
      }
    } else if (body.position.x > maxX) {
      this.tmpVec.x = maxX;
      this.tmpVec.y = body.position.y;
      this.matter.body.setPosition(body, this.tmpVec);
      if (body.velocity.x > 0) {
        this.setFighterVx(body, f.knockbackMs > 0 ? -body.velocity.x * 0.28 : 0);
      }
    }

    if (f.jumpLeaveMs > 0) f.jumpLeaveMs -= dtMs;

    // Authoritative support probe: geometry beats flickering contact normals.
    const support = this.probeSupport(body);
    const vy60 = body.velocity.y;
    const supported =
      support.found && vy60 > -1.5 && f.jumpLeaveMs <= 0 && !this.roundEnded;

    if (supported) {
      f.coyoteMs = MOVE.coyoteMs;
      f.surfaceKind = support.surface;
      f.groundNormalY = -1;
      f.groundNormalX = 0;
      f.groundVx =
        support.block && !support.block.body.isStatic ? support.block.body.velocity.x : 0;
      f.groundBlock = support.onFloor ? undefined : support.block;
      f.onSolidFloor = support.onFloor;
    } else if (f.coyoteMs > 0) {
      f.coyoteMs -= dtMs;
      if (f.coyoteMs <= 0) {
        f.surfaceKind = 'solid';
        f.groundNormalY = -1;
        f.groundNormalX = 0;
        f.groundVx = 0;
        f.groundBlock = undefined;
        f.onSolidFloor = false;
      }
    }
    let isGrounded = f.coyoteMs > 0 && f.jumpLeaveMs <= 0;
    f.groundedFrames = isGrounded ? 3 : 0;

    if (f.fireCooldownMs > 0) f.fireCooldownMs -= dtMs;
    if (f.bloom > 0) f.bloom = Math.max(0, f.bloom - dtMs / 1100);
    if (f.dashCooldownMs > 0) f.dashCooldownMs -= dtMs;
    if (f.dashActiveMs > 0) f.dashActiveMs -= dtMs;
    if (f.knockbackMs > 0) f.knockbackMs -= dtMs;
    if (f.blockImpactCooldownMs > 0) f.blockImpactCooldownMs -= dtMs;
    if (f.bodyBashCooldownMs > 0) f.bodyBashCooldownMs -= dtMs;
    if (input.upJust) {
      f.jumpBufferMs = MOVE.jumpBufferMs;
    } else if (f.jumpBufferMs > 0) {
      f.jumpBufferMs -= dtMs;
    }
    if (f.squintMs > 0) f.squintMs -= dtMs;
    if (f.jetActiveMs > 0) f.jetActiveMs -= dtMs;
    if (f.jetSeekMs > 0) f.jetSeekMs = Math.max(0, f.jetSeekMs - dtMs);
    if (f.jetHitCooldownMs > 0) f.jetHitCooldownMs -= dtMs;
    if (f.shieldMs > 0) f.shieldMs = Math.max(0, f.shieldMs - dtMs);
    if (f.overdriveMs > 0) f.overdriveMs = Math.max(0, f.overdriveMs - dtMs);
    if (f.cagedMs > 0) f.cagedMs = Math.max(0, f.cagedMs - dtMs);

    if (f.burnMs > 0) {
      f.burnMs = Math.max(0, f.burnMs - dtMs);
      f.burnTickMs += dtMs;
      if (f.burnTickMs >= 320 && !f.dead && !this.roundEnded) {
        f.burnTickMs = 0;
        f.hp = Math.max(0, f.hp - 2);
      }
      if (Math.random() < 0.25) {
        this.spawnBurst(
          f.bodySprite.x + Phaser.Math.Between(-20, 20),
          f.bodySprite.y + Phaser.Math.Between(-20, 20),
          Math.random() < 0.5 ? COLORS.BURN_ORANGE : COLORS.ENERGY_YELLOW,
          1
        );
      }
    }

    // Unified Energy regeneration (shared by weapon ammo + dashes)
    const energyStep = computeEnergyStep({
      energy: f.energy,
      maxEnergy: MAX_ENERGY,
      regenDelayMs: f.energyRegenDelayMs,
      dtMs,
      overdriveMs: f.overdriveMs,
      isGrounded,
      isMoving: input.left || input.right,
      regenPerSec: f.regenPerSec,
    });
    f.energy = energyStep.nextEnergy;
    f.energyRegenDelayMs = energyStep.nextRegenDelayMs;

    if (!f.dead && !this.roundEnded) {
      const moveFactor = (f.cagedMs > 0 ? 0.56 : 1) * (f.overdriveMs > 0 ? 1.12 : 1);
      const moveDir = ((input.right ? 1 : 0) - (input.left ? 1 : 0)) as -1 | 0 | 1;
      if (moveDir !== 0) {
        f.facing = moveDir;
      }

      const hitHalf = (PLAYER_SIZE - 4) * 0.5;

      // Physics Law 1: centre of mass must sit over the support polygon.
      let edgeTipAngle = 0;
      let edgeSlipVx = 0;
      if (support.found && !support.onFloor && isGrounded) {
        const eq = computeEdgeEquilibrium({
          playerX: body.position.x,
          supportMinX: support.minX,
          supportMaxX: support.maxX,
          onSolidFloor: false,
        });
        edgeTipAngle = eq.tipAngleRad;
        if (!eq.hasSupport) {
          // CoM has passed the ledge: lose footing, lean outward and drop cleanly.
          f.groundedFrames = 0;
          f.coyoteMs = Math.min(f.coyoteMs, 20);
          isGrounded = false;
          edgeSlipVx = eq.slipVx;
          if (body.velocity.y < 0.2) {
            const dropVy = 0.3 * STEP_VEL_SCALE;
            body.positionPrev.y = body.position.y - dropVy;
            body.velocity.y = 0.3;
          }
        }
      }

      const weaponWeight = WEAPON_SPECS[f.weaponId].weight;
      const hasExternalMomentum =
        f.dashActiveMs > 0 || f.jetActiveMs > 0 || f.knockbackMs > 0;
      const relVx60 = isGrounded ? body.velocity.x - f.groundVx : body.velocity.x;
      const groundSlopeSign: -1 | 0 | 1 =
        Math.abs(f.groundNormalX) > 0.04 ? (Math.sign(f.groundNormalX) as -1 | 1) : 0;

      const moveStep = computeMovementStep({
        moveDir,
        downHeld: input.down,
        vx: relVx60,
        vy: vy60,
        isGrounded,
        surface: f.surfaceKind,
        moveFactor,
        hasExternalMomentum,
        weight: weaponWeight,
        airDragJitter: f.airDragJitter,
        windVx: this.windState.currentVx,
        groundNormalY: f.groundNormalY,
        groundSlopeSign,
        dtMs,
      });

      let targetVx = moveStep.nextVx;
      if (edgeSlipVx !== 0) {
        // Teetering over an edge adds an outward nudge, but a player actively
        // steering back into the platform can still fight it.
        const dir = Math.sign(edgeSlipVx);
        if (Math.sign(targetVx) !== dir) {
          targetVx += edgeSlipVx;
        } else if (Math.abs(targetVx) < Math.abs(edgeSlipVx)) {
          targetVx = edgeSlipVx;
        }
      }

      // Pressing into a solid wall: kill the inward velocity instead of letting
      // the position solver shove us back out (that shove was the old wall jitter).
      const wallDir = this.probeWallContact(body, moveDir !== 0 ? moveDir : f.facing);
      const blockedHoriz = moveDir !== 0 && wallDir === moveDir;

      const desiredVx =
        blockedHoriz && Math.sign(targetVx) === moveDir
          ? 0
          : (isGrounded ? f.groundVx : 0) + targetVx;
      this.setFighterVx(body, desiredVx);
      this.applyExtraGravity(body, moveStep.extraGravity);

      // Terminal fall speed + wall slide (pressing into a wall while airborne).
      if (!isGrounded) {
        const sliding = wallDir !== 0 && f.knockbackMs <= 0 && body.velocity.y > 0;
        if (sliding && body.velocity.y > MOVE.wallSlideMaxFall) {
          body.positionPrev.y = body.position.y - MOVE.wallSlideMaxFall * STEP_VEL_SCALE;
          body.velocity.y = MOVE.wallSlideMaxFall;
          if (Math.random() < 0.18) {
            this.spawnBurst(
              f.bodySprite.x + wallDir * PLAYER_SIZE * 0.4,
              f.bodySprite.y + PLAYER_SIZE * 0.3,
              COLORS.STONE_LIGHT,
              1
            );
          }
        } else if (body.velocity.y > MOVE.maxFallSpeed) {
          body.positionPrev.y = body.position.y - MOVE.maxFallSpeed * STEP_VEL_SCALE;
          body.velocity.y = MOVE.maxFallSpeed;
        }
      }

      // Grounded micro-step forgiveness so 2-6px seam misalignment never snags running
      if (isGrounded && moveDir !== 0 && edgeSlipVx === 0) {
        const feetY = body.position.y + hitHalf;
        const reachX = (PLAYER_SIZE + BLOCK_SIZE) * 0.5 + 3;
        for (let b = 0; b < this.blocks.length; b++) {
          const tb = this.blocks[b];
          if (tb.destroyed) continue;
          const dx = tb.sprite.x - body.position.x;
          if (Math.sign(dx) !== moveDir || Math.abs(dx) > reachX) continue;
          const blockTop = tb.sprite.y - BLOCK_SIZE * 0.5;
          const stepH = feetY - blockTop;
          if (stepH > 0.5 && stepH <= 6) {
            this.tmpVec.x = body.position.x;
            this.tmpVec.y = body.position.y - 1.5;
            this.matter.body.setPosition(body, this.tmpVec);
            break;
          }
        }
      }

      // Subtle overhead corner-graze nudge so jumps clipping a platform corner slide past cleanly
      if (!isGrounded && vy60 < -2.2) {
        const halfSpan = hitHalf + BLOCK_SIZE * 0.5;
        for (let b = 0; b < this.blocks.length; b++) {
          const tb = this.blocks[b];
          if (tb.destroyed) continue;
          const dy = tb.sprite.y - body.position.y;
          if (dy < -halfSpan - 4 || dy > -halfSpan + 14) continue;
          const dx = body.position.x - tb.sprite.x;
          const overlapX = halfSpan - Math.abs(dx);
          if (overlapX > 0 && overlapX <= 10) {
            this.tmpVec.x = body.position.x + Math.sign(dx || moveDir || 1) * 1.8;
            this.tmpVec.y = body.position.y;
            this.matter.body.setPosition(body, this.tmpVec);
            break;
          }
        }
      }

      // Jump: coyote time + pre-land buffer + variable release cut, and a wall
      // jump when airborne and pressed against a wall.
      const bufferedPress = input.upJust || (isGrounded && f.jumpBufferMs > 0 && input.up);
      const jumpStep = computeJumpHoldStep(
        f.jumpHoldMs,
        dtMs,
        isGrounded,
        input.up,
        bufferedPress,
        vy60 < -0.5
      );
      f.jumpHoldMs = jumpStep.nextHoldMs;
      const wantJump = input.upJust || f.jumpBufferMs > 0;
      const canWallJump = !isGrounded && wallDir !== 0 && wantJump && f.knockbackMs <= 0;

      if (jumpStep.triggerInitialJump) {
        f.coyoteMs = 0;
        f.groundedFrames = 0;
        f.jumpBufferMs = 0;
        f.jumpLeaveMs = 80;
        f.airDragJitter = Phaser.Math.FloatBetween(-0.004, 0.01);
        const weightJumpMod = 1 / Math.sqrt(weaponWeight);
        // Dash-jump: jumping out of a dash keeps the dash momentum and adds a
        // launch boost, so a dash + jump crosses most of the arena in one arc.
        const dashBoost = f.dashActiveMs > 0 ? MOVE.dashJumpBoost : 1;
        const jumpUnits = MOVE.jumpSpeed * weightJumpMod * moveFactor * dashBoost;
        this.matter.body.setVelocity(body, { x: body.velocity.x, y: -jumpUnits });
        // Newton's 3rd Law: equal-and-opposite downward takeoff reaction onto dynamic supporting block
        if (f.groundBlock && !f.groundBlock.destroyed && !f.groundBlock.body.isStatic) {
          f.groundBlock.sprite.setAwake();
          this.tmpVec.x = 0;
          this.tmpVec.y = (0.022 * weaponWeight) / STEP_VEL_SCALE;
          this.matter.body.applyForce(f.groundBlock.body, f.groundBlock.body.position, this.tmpVec);
        }
        f.groundBlock = undefined;
        f.onSolidFloor = false;
        this.spawnBurst(f.bodySprite.x, f.bodySprite.y + PLAYER_SIZE * 0.42, COLORS.WHITE, 4);
        sound.jump();
      } else if (canWallJump) {
        // Kick off the wall: horizontal push away, vertical lift, facing flips.
        f.facing = (-wallDir as 1 | -1);
        f.coyoteMs = 0;
        f.groundedFrames = 0;
        f.jumpBufferMs = 0;
        f.jumpHoldMs = 0;
        f.jumpLeaveMs = 90;
        f.knockbackMs = 0;
        this.matter.body.setVelocity(body, {
          x: -wallDir * MOVE.wallJumpPush * moveFactor,
          y: -MOVE.wallJumpLift * moveFactor,
        });
        this.spawnBurst(
          f.bodySprite.x + wallDir * PLAYER_SIZE * 0.45,
          f.bodySprite.y,
          COLORS.WHITE,
          6
        );
        sound.jump();
      } else if (jumpStep.cutEarly) {
        // Release early: cut the upward arc proportionally (not the whole jump).
        const cutUnits = body.velocity.y * MOVE.jumpCutFactor;
        body.positionPrev.y = body.position.y - cutUnits * STEP_VEL_SCALE;
        body.velocity.y = cutUnits;
      }

      // Bounded upright posture + realistic ledge-teeter lean
      const maxTilt = f.knockbackMs > 0 ? 0.34 : edgeSlipVx !== 0 ? 0.28 : 0.14;
      if (Math.abs(body.angle) > maxTilt) {
        this.matter.body.setAngle(body, Math.sign(body.angle) * maxTilt);
        this.matter.body.setAngularVelocity(body, body.angularVelocity * 0.3);
      }
      if (f.knockbackMs <= 0) {
        const targetLean =
          edgeTipAngle !== 0
            ? edgeTipAngle
            : isGrounded
              ? moveDir * 0.06
              : moveDir * 0.05;
        const stiffness = isGrounded ? 0.16 * STEP_VEL_SCALE : 0.06 * STEP_VEL_SCALE;
        const damping = isGrounded ? 0.72 : 0.86;
        this.matter.body.setAngularVelocity(
          body,
          body.angularVelocity * damping + (targetLean - body.angle) * stiffness
        );
      }

      // Dash consumes DASH_ENERGY_COST from the unified Energy Bar (free during Overdrive)
      if (input.dashJust && f.dashCooldownMs <= 0) {
        const canDash = f.overdriveMs > 0 || f.energy >= DASH_ENERGY_COST;
        if (canDash) {
          sound.dash();
          f.dashCooldownMs = DASH_COOLDOWN_MS;
          f.dashActiveMs = MOVE.dashMs;
          if (f.overdriveMs <= 0) {
            f.energy = Math.max(0, f.energy - DASH_ENERGY_COST);
            f.energyRegenDelayMs = Math.max(DASH_REGEN_DELAY_MS, f.regenDelayMs * 0.75);
          }

          let dx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
          let dy = (input.down ? 1 : 0) - (input.up ? 1 : 0);
          if (dx === 0 && dy === 0) dx = f.facing;
          const len = Math.hypot(dx, dy) || 1;
          const cageMod = f.cagedMs > 0 ? 0.68 : 1;
          const dashSpeed = MOVE.dashSpeed * cageMod * (f.overdriveMs > 0 ? 1.15 : 1);
          const dashVx = (dx / len) * dashSpeed;
          // Diagonal dashes trade a little speed for lift; a flat dash keeps the
          // vertical momentum you already had (no artificial float).
          const dashVy =
            dy !== 0 ? (dy / len) * dashSpeed * MOVE.dashLiftTrade : body.velocity.y;
          this.matter.body.setVelocity(body, { x: dashVx, y: dashVy });
          f.squintMs = 150;
          this.spawnBurst(
            f.bodySprite.x,
            f.bodySprite.y,
            f.overdriveMs > 0 ? COLORS.ENERGY_YELLOW : COLORS.DASH_READY,
            8
          );
        } else {
          f.dashCooldownMs = 160;
          f.lowEnergyFlashMs = 160;
          sound.emptyClick();
        }
      }

      f.aimState = updateKeyboardAimState(f.aimState, {
        facing: f.facing,
        moveDir,
        upHeld: input.up,
        downHeld: input.down,
        bodyAngleRad: body.angle,
        dtMs,
      });
      f.aimAngle = f.aimState.angle;

      const autoFire = WEAPON_SPECS[f.weaponId].auto === true;
      if (
        (autoFire ? input.shootHeld : input.shootJust || input.shootHeld) &&
        f.fireCooldownMs <= 0
      ) {
        this.fireWeapon(f);
      }
    }
  }

  private syncFighterVisuals(f: Fighter, dtMs: number): void {
    if (f.lowEnergyFlashMs > 0) f.lowEnergyFlashMs = Math.max(0, f.lowEnergyFlashMs - dtMs);

    // Trailing HP damage ghost smoothing
    if (f.hpGhost > f.hp) {
      f.hpGhost = Math.max(f.hp, f.hpGhost - (36 * dtMs) / 1000);
    } else if (f.hpGhost < f.hp) {
      f.hpGhost = f.hp;
    }

    // Pooled flash decay
    if (f.flashMs > 0) {
      f.flashMs -= dtMs;
      if (f.flashMs <= 0) {
        f.flashSprite.setVisible(false);
      } else {
        f.flashSprite.setAlpha(f.flashMs / 85);
      }
    }

    if (f.blinkMs > 0) {
      f.blinkMs -= dtMs;
    } else {
      f.nextBlinkMs -= dtMs;
      if (f.nextBlinkMs <= 0) {
        f.blinkMs = 120;
        f.nextBlinkMs = Phaser.Math.Between(2400, 4400);
      }
    }

    const bx = f.bodySprite.x;
    const by = f.bodySprite.y;
    const rot = f.bodySprite.rotation;
    const bAngle = f.bodySprite.angle;
    f.shadowSprite.setPosition(bx + 5, by + 6).setAngle(bAngle);

    // 360-degree upright weapon rotation aligned 1:1 with aimAngle.
    // The sprite is pivoted on its grip, so it just has to be placed where the
    // hands are: out along the aim direction and a little low, perpendicular to
    // it, so the barrel never paints over the visor.
    const hands = this.weaponHandPoint(f);
    f.weaponSprite.setPosition(hands.x, hands.y);
    f.weaponSprite.setFlipX(false);
    f.weaponSprite.setFlipY(Math.cos(f.aimAngle) < 0);
    f.weaponSprite.setRotation(f.aimAngle);

    // Cached texture eyes (no per-frame vector redraw)
    const nextEye: Fighter['eyeState'] =
      f.dead || f.hp <= 0 ? 'ko' : f.squintMs > 0 || f.blinkMs > 0 ? 'squint' : 'normal';
    if (nextEye !== f.eyeState) {
      f.eyeState = nextEye;
      f.eyesSprite.setTexture(`eyes_${nextEye}`);
    }
    const lookX = f.facing * 4;
    const localY = -12;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);
    f.eyesSprite.setPosition(
      bx + lookX * cosR - localY * sinR,
      by + lookX * sinR + localY * cosR
    );
    f.eyesSprite.setRotation(rot);

    // Cached status aura sprite
    const nextAura: Fighter['auraState'] =
      f.shieldMs > 0 ? 'shield' : f.overdriveMs > 0 ? 'energy' : 'none';
    if (nextAura !== f.auraState) {
      f.auraState = nextAura;
      if (nextAura === 'none') {
        f.auraSprite.setVisible(false);
      } else {
        f.auraSprite.setTexture(nextAura === 'shield' ? 'aura_shield' : 'aura_energy');
        f.auraSprite.setVisible(true);
      }
    }
    if (nextAura !== 'none') {
      f.auraSprite.setPosition(bx, by).setRotation(rot);
    }

    if (f.cagedMs > 0) {
      f.cageOverlay.setVisible(true).setPosition(bx, by).setAngle(bAngle);
    } else if (f.cageOverlay.visible) {
      f.cageOverlay.setVisible(false);
    }
  }

  /** Where the fighter's hands (and therefore the held weapon's grip) sit. */
  private weaponHandPoint(f: Fighter): { x: number; y: number; dirX: number; dirY: number } {
    const dirX = Math.cos(f.aimAngle);
    const dirY = Math.sin(f.aimAngle);
    // Perpendicular to the aim, pointing "down" so the hand hangs below the arm.
    const perpX = -dirY;
    const perpY = dirX;
    // Anchor the *back* of the weapon just inside the cube, so short pistols and
    // fat orbs get pushed out as far as long rifles do.
    const hold = WEAPON_HOLD[f.weaponId];
    const drawn = this.weaponDrawnWidth(f.weaponId);
    // The back end of the sprite starts just outside the cube, so a held weapon
    // reads as *carried* instead of being painted across the fighter's face.
    const out = WEAPON_HAND_REAR + hold.x * drawn;
    // Sideways clearance grows as the aim goes vertical, so a rifle aimed at the
    // ceiling is held beside the face instead of painting over the visor - but
    // never so low that a piano drags through the floor.
    const drop = Phaser.Math.Clamp(
      Math.min(WEAPON_HAND_DROP + Math.abs(dirY) * 12, WEAPON_HAND_FLOOR - (1 - hold.y) * this.weaponDrawnHeight(f.weaponId)),
      0,
      40
    );
    return {
      x: f.bodySprite.x + dirX * out + perpX * drop,
      y: f.bodySprite.y + dirY * out + perpY * drop,
      dirX,
      dirY,
    };
  }

  /**
   * Width of the weapon's sprite, in *texture* pixels. Textures are drawn at
   * 2x supersampling, so this is the number the scale must divide.
   */
  private weaponTextureWidth(id: WeaponId): number {
    const frame = this.textures.getFrame(`weapon_${id}`);
    return frame?.width ?? (WEAPON_ART[id]?.w ?? 44) * 2;
  }

  /** Sprite scale that makes a weapon the length WEAPON_DRAWN_WIDTH asks for. */
  private weaponHoldScale(id: WeaponId): number {
    return WEAPON_DRAWN_WIDTH[id] / this.weaponTextureWidth(id);
  }

  /** On-screen length of a weapon sprite, in game pixels. */
  private weaponDrawnWidth(id: WeaponId): number {
    return WEAPON_DRAWN_WIDTH[id];
  }

  /** On-screen height of a weapon sprite, in game pixels. */
  private weaponDrawnHeight(id: WeaponId): number {
    const frame = this.textures.getFrame(`weapon_${id}`);
    return (frame?.height ?? (WEAPON_ART[id]?.h ?? 44) * 2) * this.weaponHoldScale(id);
  }

  /** Distance from the hands to the muzzle, i.e. how far the barrel reaches. */
  private weaponBarrelLength(f: Fighter): number {
    const hold = WEAPON_HOLD[f.weaponId];
    return Math.max(8, this.weaponDrawnWidth(f.weaponId) * (1 - hold.x));
  }

  /** The opponent, or null when there is nobody left alive to hunt. */
  private nearestEnemy(f: Fighter): Fighter | null {
    const other = f.id === 1 ? this.p2 : this.p1;
    if (!other || other.dead) return null;
    return other;
  }

  /**
   * Direction (unit vector) from the fighter to the nearest opponent, with a
   * little velocity lead. `locked` is false when there is no target, in which
   * case the fighter's own aim is used.
   */
  private aimAtNearestEnemy(
    f: Fighter,
    projectileSpeed: number
  ): { x: number; y: number; locked: boolean } {
    const aimX = Math.cos(f.aimAngle);
    const aimY = Math.sin(f.aimAngle);
    const target = this.nearestEnemy(f);
    if (!target) return { x: aimX, y: aimY, locked: false };

    const dx = target.bodySprite.x - f.bodySprite.x;
    const dy = target.bodySprite.y - f.bodySprite.y;
    const dist = Math.hypot(dx, dy) || 1;

    // Matter velocity units are px/step at 60Hz, so 1 unit ~= 60 px/s.
    const travelSec = dist / Math.max(120, projectileSpeed * 60);
    const leadSec = Phaser.Math.Clamp(travelSec * 0.7, 0, 0.4);
    const px = dx + target.body.velocity.x * 60 * leadSec;
    const py = dy + target.body.velocity.y * 60 * leadSec;
    const len = Math.hypot(px, py) || 1;
    return { x: px / len, y: py / len, locked: true };
  }

  /**
   * Jet Arrow homing: while the thrust window is open the cube steers toward
   * the nearest opponent instead of flying blind, with a capped turn rate so
   * the curve is readable and can still be dodged.
   */
  private applyThrustSteering(f: Fighter, dtMs: number): void {
    if (f.jetSeekMs <= 0 || f.dead) return;
    const target = this.nearestEnemy(f);
    if (!target) return;
    const body = f.body;
    const speed = Math.hypot(body.velocity.x, body.velocity.y);
    if (speed < 2.5) return;

    const desired = Math.atan2(
      target.body.position.y - body.position.y,
      target.body.position.x - body.position.x
    );
    const current = Math.atan2(body.velocity.y, body.velocity.x);
    const maxTurn = (6.2 * dtMs) / 1000;
    const turn = Phaser.Math.Clamp(
      Phaser.Math.Angle.Wrap(desired - current),
      -maxTurn,
      maxTurn
    );
    const next = current + turn;
    const cruise = Math.min(speed, 16.5);
    this.matter.body.setVelocity(body, {
      x: Math.cos(next) * cruise,
      y: Math.sin(next) * cruise,
    });
    f.aimAngle = next;
    f.facing = Math.cos(next) >= 0 ? 1 : -1;
    if (Math.random() < 0.5) {
      this.spawnBurst(
        f.bodySprite.x - Math.cos(next) * 18,
        f.bodySprite.y - Math.sin(next) * 18,
        COLORS.SHIELD_CYAN,
        1
      );
    }
  }

  /** True when a cube centred on (x, y) is clear of every block and the walls. */
  private isSpotClear(x: number, y: number, half: number): boolean {
    if (x - half < 2 || x + half > GAME_WIDTH - 2) return false;
    if (y - half > GAME_HEIGHT + 60) return false;
    for (let i = 0; i < this.blocks.length; i++) {
      const tb = this.blocks[i];
      if (tb.destroyed) continue;
      const bb = tb.body.bounds;
      const ox = Math.min(x + half, bb.max.x) - Math.max(x - half, bb.min.x);
      const oy = Math.min(y + half, bb.max.y) - Math.max(y - half, bb.min.y);
      if (ox > 1.5 && oy > 1.5) return false;
    }
    return true;
  }

  /** Deepest AABB overlap between a cube at (x, y) and the level's blocks. */
  private blockPenetrationAt(x: number, y: number, half: number): number {
    let worst = 0;
    for (let i = 0; i < this.blocks.length; i++) {
      const tb = this.blocks[i];
      if (tb.destroyed) continue;
      const bb = tb.body.bounds;
      const ox = Math.min(x + half, bb.max.x) - Math.max(x - half, bb.min.x);
      const oy = Math.min(y + half, bb.max.y) - Math.max(y - half, bb.min.y);
      if (ox > 0 && oy > 0) worst = Math.max(worst, Math.min(ox, oy));
    }
    return worst;
  }

  /**
   * Anti-phasing guard.
   *
   * A cube can end up inside level geometry when a weapon spawns a block on top
   * of it (piano, cage, boulder), when it is teleported in, or when Matter.js --
   * which has no continuous collision detection -- resolves a very fast step the
   * wrong way. Nudging along the shallowest axis just pings the cube into the
   * neighbouring block, so instead this searches outward for the nearest spot
   * that is actually clear and drops the cube there, killing the velocity that
   * was carrying it into the wall. Resting contact (a couple of pixels of
   * Matter slop) is left alone.
   */
  private resolvePhasing(f: Fighter): void {
    if (f.dead) return;
    const body = f.body;
    const half = (PLAYER_SIZE - 4) / 2;
    const px = body.position.x;
    const py = body.position.y;

    const pen = this.blockPenetrationAt(px, py, half);
    if (pen > 6) {
      const dirs: Array<[number, number]> = [
        [0, -1],
        [-1, 0],
        [1, 0],
        [0, 1],
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ];
      let found = false;
      for (let step = 2; step <= 200 && !found; step += 2) {
        for (let d = 0; d < dirs.length; d++) {
          const nx = px + dirs[d][0] * step;
          const ny = py + dirs[d][1] * step;
          if (!this.isSpotClear(nx, ny, half)) continue;
          this.tmpVec.x = nx;
          this.tmpVec.y = ny;
          this.matter.body.setPosition(body, this.tmpVec);
          // Keep the tangential slide, drop the part that was boring into the wall.
          const pushX = dirs[d][0];
          const pushY = dirs[d][1];
          const into = body.velocity.x * -pushX + body.velocity.y * -pushY;
          this.matter.body.setVelocity(body, {
            x: body.velocity.x + (into > 0 ? pushX * into : 0),
            y: body.velocity.y + (into > 0 ? pushY * into : 0),
          });
          this.spawnBurst(nx, ny + half * 0.6, COLORS.STONE_LIGHT, 3);
          found = true;
          break;
        }
      }
      if (!found) {
        // Completely boxed in: lift straight up so the cube can never sink away.
        this.tmpVec.x = px;
        this.tmpVec.y = py - Math.max(pen, 8) - 2;
        this.matter.body.setPosition(body, this.tmpVec);
        this.matter.body.setVelocity(body, { x: 0, y: 0 });
      }
    }

    // Cubes must never fuse: separate them along their shallowest axis.
    const other = f.id === 1 ? this.p2 : this.p1;
    if (!other || other.dead) return;
    const curX = body.position.x;
    const curY = body.position.y;
    const ob = other.body.bounds;
    const sepX = Math.min(curX + half, ob.max.x) - Math.max(curX - half, ob.min.x);
    const sepY = Math.min(curY + half, ob.max.y) - Math.max(curY - half, ob.min.y);
    if (sepX <= 0 || sepY <= 0) return;
    const stackDepth = Math.min(sepX, sepY);
    if (stackDepth <= 6) return;
    const push = stackDepth * 0.5 + 1;
    if (sepX < sepY) {
      const dir = curX >= other.body.position.x ? 1 : -1;
      this.tmpVec.x = curX + dir * push;
      this.tmpVec.y = curY;
      this.matter.body.setPosition(body, this.tmpVec);
      this.matter.body.setVelocity(body, {
        x: dir * Math.max(2, Math.abs(body.velocity.x) * 0.3),
        y: body.velocity.y,
      });
    } else {
      const dir = curY >= other.body.position.y ? 1 : -1;
      this.tmpVec.x = curX;
      this.tmpVec.y = curY + dir * push;
      this.matter.body.setPosition(body, this.tmpVec);
      this.matter.body.setVelocity(body, {
        x: body.velocity.x,
        y: dir * Math.max(2, Math.abs(body.velocity.y) * 0.3),
      });
    }
  }

  private fireWeapon(f: Fighter): void {
    const spec = WEAPON_SPECS[f.weaponId];
    const hasEnergy = f.overdriveMs > 0 || f.energy >= spec.energyCost;
    if (!hasEnergy) {
      f.fireCooldownMs = Math.min(spec.cooldownMs, 180);
      f.lowEnergyFlashMs = 160;
      sound.emptyClick();
      return;
    }

    if (f.overdriveMs <= 0) {
      f.energy = Math.max(0, f.energy - spec.energyCost);
      f.energyRegenDelayMs = f.regenDelayMs;
    }

    f.fireCooldownMs = spec.cooldownMs;
    f.squintMs = 130;

    const body = f.body;
    const dirX = Math.cos(f.aimAngle);
    const dirY = Math.sin(f.aimAngle);
    // Projectiles still leave from just outside the cube's own hitbox (so a
    // round can never spawn on the far side of a wall hugging the fighter),
    // while the flash itself is drawn at the real muzzle of the sprite.
    const hands = this.weaponHandPoint(f);
    const barrel = this.weaponBarrelLength(f);
    const muzzleX = f.bodySprite.x + dirX * 26;
    const muzzleY = f.bodySprite.y + dirY * 26;
    const flashX = hands.x + dirX * barrel;
    const flashY = hands.y + dirY * barrel;
    const beamStartX = f.bodySprite.x + dirX * 10;
    const beamStartY = f.bodySprite.y + dirY * 10;
    const lobLift = Math.abs(dirY) < 0.35 ? -2.4 : 0;

    if (spec.recoil > 0) {
      const kick = spec.recoil * 70;
      if (kick > 2.2) {
        f.knockbackMs = Math.max(f.knockbackMs, 140);
      }
      const vx60 = body.velocity.x;
      const vy60 = body.velocity.y;
      this.matter.body.setVelocity(body, {
        x: Math.max(-16, Math.min(16, vx60 - dirX * kick)),
        y: Math.max(-12.5, Math.min(16, vy60 - dirY * kick - (Math.abs(dirY) < 0.2 ? 0.35 : 0))),
      });
    }

    switch (spec.archetype) {
      // ---------------------------------------------------------------- burst
      case 'burst': {
        // Duelist Sidearm: one trigger pull = three pinpoint rounds.
        sound.shotLight();
        this.triggerMuzzleFlash(f, flashX, flashY, 0xffe442, 10);
        const perRound = spec.damage / 3;
        for (let i = 0; i < 3; i++) {
          const roundAngle = f.aimAngle + (i - 1) * 0.014;
          this.spawnProjectile(
            f,
            'handgun',
            muzzleX,
            muzzleY,
            Math.cos(roundAngle) * 16.5,
            Math.sin(roundAngle) * 16.5,
            {
              tex: 'proj_handgun',
              w: 18,
              h: 12,
              bodyW: 12,
              bodyH: 8,
              restitution: 0.1,
              gravityScale: 0.14,
              damage: perRound,
            }
          );
        }
        break;
      }

      // ---------------------------------------------------------------- spray
      case 'spray': {
        // Rattle SMG: cheap rounds, accuracy falls apart while you hold fire.
        sound.shotLight();
        this.triggerMuzzleFlash(f, flashX, flashY, 0xffe442, 8);
        const bloomRad = 0.018 + f.bloom * 0.2;
        const sprayAngle = f.aimAngle + Phaser.Math.FloatBetween(-bloomRad, bloomRad);
        f.bloom = Math.min(1, f.bloom + 0.17);
        this.spawnProjectile(
          f,
          'smg',
          muzzleX,
          muzzleY,
          Math.cos(sprayAngle) * 18.5,
          Math.sin(sprayAngle) * 18.5,
          {
            tex: 'proj_smg',
            w: 13,
            h: 8,
            bodyW: 10,
            bodyH: 6,
            restitution: 0.05,
            gravityScale: 0.18,
          }
        );
        break;
      }

      // ----------------------------------------------------------------- rail
      case 'rail': {
        // Rail Sniper: hypervelocity slug that drills through cover and a body.
        sound.shotHeavy();
        this.triggerMuzzleFlash(f, flashX, flashY, 0xffe442, 15);
        this.spawnProjectile(f, 'sniper', muzzleX, muzzleY, dirX * 30, dirY * 30, {
          tex: 'proj_sniper',
          w: 30,
          h: 8,
          bodyW: 26,
          bodyH: 6,
          restitution: 0.05,
          gravityScale: 0.06,
          pierce: 3,
          ttlMs: 2400,
        });
        break;
      }

      // ---------------------------------------------------------------- flame
      case 'flame': {
        // Burner: short cone, tiny direct damage, sets the target on fire.
        sound.playNoise(0.06, 0.035, 300);
        const slot = this.flamePool[this.flameCursor];
        this.flameCursor = (this.flameCursor + 1) % FLAME_POOL_SIZE;
        const speed = 390;
        const spread = (Math.random() - 0.5) * 80;
        slot.active = true;
        slot.ownerId = f.id;
        slot.vx = dirX * speed + (Math.abs(dirY) > 0.5 ? spread : 0);
        slot.vy = dirY * speed + (Math.abs(dirX) > 0.5 ? spread : 0);
        slot.lifeMs = 390;
        slot.maxLifeMs = 390;
        slot.hitMask = 0;
        slot.sprite
          .setPosition(muzzleX, muzzleY)
          .setTint(Math.random() < 0.35 ? 0xffffff : Math.random() < 0.65 ? 0xffaa22 : 0xff4518)
          .setAlpha(1)
          .setActive(true)
          .setVisible(true);
        break;
      }

      // ------------------------------------------------------------- ricochet
      case 'ricochet': {
        // Bouncy Plasma: pinballs around the level and charges up per bounce.
        sound.bounce();
        this.spawnProjectile(f, 'plasma', muzzleX, muzzleY, dirX * 12.2, dirY * 12.2, {
          tex: 'proj_plasma',
          w: 28,
          h: 28,
          isCircle: true,
          restitution: 0.97,
          friction: 0,
          frictionAir: 0.0008,
          gravityScale: 0.3,
          ttlMs: 5200,
        });
        break;
      }

      // --------------------------------------------------------------- roller
      case 'roller': {
        // Boulder Cannon: heavy round rock that rolls and grinds through cover.
        sound.shotHeavy();
        this.spawnProjectile(f, 'boulder', muzzleX, muzzleY, dirX * 12.4, dirY * 12.4 + lobLift, {
          tex: 'proj_boulder',
          w: 40,
          h: 40,
          isCircle: true,
          density: 0.0095,
          restitution: 0.22,
          friction: 0.012,
          frictionAir: 0.0015,
          gravityScale: 1,
          ttlMs: 7000,
          angularVel: f.facing * 0.34 * STEP_VEL_SCALE,
        });
        break;
      }

      // ----------------------------------------------------------------- drop
      case 'drop': {
        // Grand Piano: hurled along the aim line. It is a real physical body -
        // it tumbles under full gravity, keeps its mass, and crushes whatever
        // it lands on. Aiming steeply down instead drops it from above.
        sound.piano();
        const thrownDown = dirY > 0.55;
        if (thrownDown) {
          const dropX = Phaser.Math.Clamp(f.bodySprite.x + dirX * 180, 70, GAME_WIDTH - 70);
          this.spawnProjectile(f, 'piano', dropX, -90, 0, 3, {
            tex: 'prop_piano',
            w: 92,
            h: 72,
            bodyW: 76,
            bodyH: 54,
            density: 0.05,
            restitution: 0.06,
            friction: 0.6,
            gravityScale: 1,
            heavy: true,
            ttlMs: 6000,
            angularVel: f.facing * 0.06 * STEP_VEL_SCALE,
          });
        } else {
          // Flat throw: a heavy lob that keeps its line long enough to be a
          // projectile, then falls like the 300 kg object it is.
          const throwSpeed = 13.5 * (1 - Math.abs(dirY) * 0.25);
          this.spawnProjectile(
            f,
            'piano',
            muzzleX,
            muzzleY - 4,
            dirX * throwSpeed,
            dirY * throwSpeed - 3.2,
            {
              tex: 'prop_piano',
              w: 92,
              h: 72,
              bodyW: 76,
              bodyH: 54,
              density: 0.05,
              restitution: 0.08,
              friction: 0.55,
              frictionAir: 0.004,
              gravityScale: 1,
              heavy: true,
              ttlMs: 6000,
              angularVel: (dirX >= 0 ? 1 : -1) * 0.35 * STEP_VEL_SCALE,
            }
          );
        }
        break;
      }

      // ----------------------------------------------------------------- trap
      case 'trap': {
        // Cage Launcher: lobbed cage that pins the target in place.
        sound.shotHeavy();
        this.spawnProjectile(f, 'cage', muzzleX, muzzleY, dirX * 12.4, dirY * 12.4 - 1.8, {
          tex: 'proj_cage',
          w: 44,
          h: 44,
          bodyW: 40,
          bodyH: 40,
          restitution: 0.3,
          gravityScale: 0.7,
          ttlMs: 5200,
          angularVel: f.facing * 0.15 * STEP_VEL_SCALE,
        });
        break;
      }

      // --------------------------------------------------------------- thrust
      case 'thrust': {
        // Jet Arrow: no projectile - the fighter is the projectile, and the
        // launch is auto-aimed at the nearest opponent (aimed manually when
        // nobody is left to hunt).
        sound.dash();
        const assist = this.aimAtNearestEnemy(f, 16.5);
        f.jetActiveMs = 340;
        f.jetSeekMs = 340;
        f.aimAngle = Math.atan2(assist.y, assist.x);
        this.matter.body.setVelocity(body, {
          x: assist.x * 16.5,
          y: assist.y * 15.5 - (assist.locked ? 1.2 : 3.0),
        });
        this.spawnBurst(f.bodySprite.x, f.bodySprite.y, COLORS.SHIELD_CYAN, 10);
        break;
      }

      // --------------------------------------------------------------- rocket
      case 'rocket': {
        sound.shotHeavy();
        this.triggerMuzzleFlash(f, flashX, flashY, 0xffaa22, 15);
        this.spawnProjectile(f, 'rocket', muzzleX, muzzleY, dirX * 12.5, dirY * 12.5, {
          tex: 'proj_rocket',
          w: 36,
          h: 22,
          bodyW: 30,
          bodyH: 16,
          restitution: 0,
          // A rocket is under thrust: it flies down the line you aimed, instead
          // of arcing into the floor like a thrown arrow.
          gravityScale: 0,
          ttlMs: 4000,
        });
        // Rocket kick: fire at the floor to launch yourself.
        if (dirY > 0.25) {
          this.matter.body.setVelocity(body, {
            x: body.velocity.x,
            y: Math.max(-16, body.velocity.y - 10.5 * dirY),
          });
          f.jetActiveMs = Math.max(f.jetActiveMs, 110);
        }
        break;
      }

      // ----------------------------------------------------------------- beam
      case 'beam': {
        // Laser Cannon: instant piercing lance plus a lingering hot wall.
        sound.laser();
        this.fireBeamWeapon(f, beamStartX, beamStartY, dirX, dirY, spec.damage, spec.knockback);
        break;
      }

      // --------------------------------------------------------------- homing
      case 'homing': {
        // Crystal Staff: slow crystal that hunts the opponent down.
        sound.laser();
        this.triggerMuzzleFlash(f, flashX, flashY, COLORS.SHIELD_CYAN, 12);
        this.spawnProjectile(f, 'staff', muzzleX, muzzleY, dirX * 9.2, dirY * 9.2, {
          tex: 'proj_crystal',
          w: 22,
          h: 22,
          isCircle: true,
          density: 0.002,
          restitution: 0.4,
          frictionAir: 0.004,
          gravityScale: 0,
          ttlMs: 1900,
          homing: true,
        });
        break;
      }
    }
  }

  /** Point-to-segment distance, used by lingering laser beams. */
  private distanceToSegment(
    px: number,
    py: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number
  ): number {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 0.0001) return Math.hypot(px - x1, py - y1);
    const t = Phaser.Math.Clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
    return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
  }

  /**
   * Charge a ricocheting plasma bolt: each wall bounce makes it faster and
   * slightly harder-hitting, up to a cap.
   */
  private chargeRicochet(proj: Projectile): void {
    if (proj.bounces >= 8) return;
    proj.bounces += 1;
    const body = proj.sprite.body as MatterJS.BodyType;
    const vx = body.velocity.x;
    const vy = body.velocity.y;
    const speed = Math.hypot(vx, vy);
    if (speed > 0.01) {
      const charged = Math.min(speed * 1.09, 27);
      this.matter.body.setVelocity(body, {
        x: (vx / speed) * charged,
        y: (vy / speed) * charged,
      });
    }
    proj.damage = Math.min(proj.damage * 1.07, proj.damage * 2);
    if (proj.bounces >= 3) proj.sprite.setTint(0xffd24a);
  }

  private rayDistanceToBox(
    ox: number,
    oy: number,
    dx: number,
    dy: number,
    cx: number,
    cy: number,
    halfSize: number
  ): number {
    const minX = cx - halfSize;
    const maxX = cx + halfSize;
    const minY = cy - halfSize;
    const maxY = cy + halfSize;

    const invDx = Math.abs(dx) > 1e-6 ? 1 / dx : 1e9;
    const invDy = Math.abs(dy) > 1e-6 ? 1 / dy : 1e9;

    const t1 = (minX - ox) * invDx;
    const t2 = (maxX - ox) * invDx;
    const t3 = (minY - oy) * invDy;
    const t4 = (maxY - oy) * invDy;

    const tMin = Math.max(Math.min(t1, t2), Math.min(t3, t4));
    const tMax = Math.min(Math.max(t1, t2), Math.max(t3, t4));
    if (tMax < 0 || tMin > tMax) return Infinity;
    return tMin >= 0 ? tMin : tMax;
  }

  private fireBeamWeapon(
    shooter: Fighter,
    startX: number,
    startY: number,
    dirX: number,
    dirY: number,
    damage: number,
    knockback: number
  ): void {
    this.triggerMuzzleFlash(shooter, startX, startY, COLORS.SHIELD_CYAN, 18);

    const maxDist = 1500;
    let hitStopDist = maxDist;

    // Clamp to screen/ground bounds analytically
    if (dirX > 1e-4) hitStopDist = Math.min(hitStopDist, (GAME_WIDTH - startX) / dirX);
    else if (dirX < -1e-4) hitStopDist = Math.min(hitStopDist, -startX / dirX);
    if (dirY > 1e-4) {
      hitStopDist = Math.min(hitStopDist, (GAME_HEIGHT - GROUND_HEIGHT - startY) / dirY);
    } else if (dirY < -1e-4) {
      hitStopDist = Math.min(hitStopDist, (-150 - startY) / dirY);
    }

    // O(N) analytical ray-box intersection against blocks (find closest stone stopper first)
    const blockDamage = 55;
    let stoneStopDist = hitStopDist;
    for (let i = 0; i < this.blocks.length; i++) {
      const tb = this.blocks[i];
      if (tb.destroyed || tb.material !== 'stone') continue;
      const t = this.rayDistanceToBox(
        startX,
        startY,
        dirX,
        dirY,
        tb.sprite.x,
        tb.sprite.y,
        BLOCK_SIZE * 0.49
      );
      if (t < stoneStopDist) {
        stoneStopDist = t;
      }
    }
    hitStopDist = stoneStopDist;

    // Damage all blocks along beam up to hitStopDist
    for (let i = this.blocks.length - 1; i >= 0; i--) {
      const tb = this.blocks[i];
      if (tb.destroyed) continue;
      const t = this.rayDistanceToBox(
        startX,
        startY,
        dirX,
        dirY,
        tb.sprite.x,
        tb.sprite.y,
        BLOCK_SIZE * 0.49
      );
      if (t <= hitStopDist + 4) {
        this.damageBlock(tb, blockDamage, dirX * 0.035, dirY * 0.035);
      }
    }

    const target = shooter.id === 1 ? this.p2 : this.p1;
    if (!target.dead) {
      const tTarget = this.rayDistanceToBox(
        startX,
        startY,
        dirX,
        dirY,
        target.bodySprite.x,
        target.bodySprite.y,
        PLAYER_SIZE * 0.48
      );
      if (tTarget <= hitStopDist) {
        this.applyHitToFighter(target, damage, dirX * knockback, (dirY - 0.22) * knockback);
        this.spawnBurst(
          startX + dirX * tTarget,
          startY + dirY * tTarget,
          COLORS.SHIELD_CYAN,
          12
        );
      }
    }

    const endX = startX + dirX * hitStopDist;
    const endY = startY + dirY * hitStopDist;

    this.beamGfx.clear();
    this.beamGfx.lineStyle(18, COLORS.SHIELD_CYAN, 0.95);
    this.beamGfx.beginPath();
    this.beamGfx.moveTo(startX, startY);
    this.beamGfx.lineTo(endX, endY);
    this.beamGfx.strokePath();
    this.beamGfx.lineStyle(7, COLORS.WHITE, 1);
    this.beamGfx.beginPath();
    this.beamGfx.moveTo(startX, startY);
    this.beamGfx.lineTo(endX, endY);
    this.beamGfx.strokePath();
    this.beamGfx.setAlpha(1).setVisible(true);
    this.beamAlpha = 1;

    // The lance lingers as a short-lived hot wall: anything that walks into it
    // gets clipped once, which is what makes the Laser Cannon a lane weapon.
    this.beamHazards.push({
      x1: startX,
      y1: startY,
      x2: endX,
      y2: endY,
      ms: 300,
      ownerId: shooter.id,
      hitIds: new Set<number>(),
    });
    if (this.beamHazards.length > 6) this.beamHazards.shift();
  }

  private updateBeam(dtMs: number): void {
    for (let i = this.beamHazards.length - 1; i >= 0; i--) {
      const hz = this.beamHazards[i];
      hz.ms -= dtMs;
      const target = hz.ownerId === 1 ? this.p2 : this.p1;
      if (!target.dead && !hz.hitIds.has(target.id)) {
        const dist = this.distanceToSegment(
          target.bodySprite.x,
          target.bodySprite.y,
          hz.x1,
          hz.y1,
          hz.x2,
          hz.y2
        );
        if (dist < PLAYER_SIZE * 0.52) {
          hz.hitIds.add(target.id);
          const sign = hz.x2 - hz.x1 >= 0 ? 1 : -1;
          this.applyHitToFighter(target, 9, sign * 0.052, -0.024);
          this.spawnBurst(target.bodySprite.x, target.bodySprite.y, COLORS.SHIELD_CYAN, 8);
        }
      }
      if (hz.ms <= 0) this.beamHazards.splice(i, 1);
    }
    if (this.beamAlpha <= 0) return;
    this.beamAlpha = Math.max(0, this.beamAlpha - dtMs / 300);
    if (this.beamAlpha <= 0) {
      this.beamGfx.setVisible(false);
    } else {
      this.beamGfx.setAlpha(this.beamAlpha);
    }
  }

  private spawnProjectile(
    owner: Fighter,
    kind: Projectile['kind'],
    x: number,
    y: number,
    vx: number,
    vy: number,
    opts: {
      tex: string;
      w: number;
      h: number;
      bodyW?: number;
      bodyH?: number;
      isCircle?: boolean;
      density?: number;
      restitution?: number;
      friction?: number;
      frictionAir?: number;
      ignoreGravity?: boolean;
      angularVel?: number;
      ttlMs?: number;
      /** Override the weapon's per-shot damage (burst splits it across rounds). */
      damage?: number;
      /** Extra bodies this round can pierce before it is spent. */
      pierce?: number;
      /** Steer toward the opponent every frame. */
      homing?: boolean;
      /** Per-body gravity multiplier: 1 = full weight, 0 = floats dead straight. */
      gravityScale?: number;
      /** Heavy physical object (piano, boulder): crushes blocks it lands on. */
      heavy?: boolean;
    }
  ): void {
    const spec = WEAPON_SPECS[owner.weaponId];
    const enemyCat = owner.id === 1 ? this.catP2 : this.catP1;
    const ownerCat = owner.id === 1 ? this.catP1 : this.catP2;

    const texImg = this.textures.get(opts.tex).getSourceImage() as HTMLImageElement | HTMLCanvasElement;
    const scaleX = opts.w / texImg.width;
    const circleRadius = opts.isCircle
      ? ((kind === 'plasma' ? opts.w * 0.44 : opts.w * 0.46) / scaleX)
      : undefined;
    const shapeOpt = circleRadius
      ? ({ type: 'circle', radius: circleRadius } as const)
      : opts.bodyW && opts.bodyH
        ? ({ type: 'rectangle', width: opts.bodyW, height: opts.bodyH } as const)
        : undefined;

    // A round used to be born 26 px from the shooter's centre - inside the 48 px
    // cube for anything fatter than a slug, so a plasma orb or a piano spawned
    // half-buried in its own owner and got flung in a random direction. Push the
    // spawn point out until the whole round clears the cube, stepping back if
    // that would put it inside terrain.
    const halfExtent = opts.isCircle
      ? opts.w * 0.46
      : Math.max(opts.bodyW ?? opts.w, opts.bodyH ?? opts.h) * 0.5;
    const clearOfOwner = PLAYER_SIZE * 0.5 + halfExtent + 3;
    const ox = owner.bodySprite.x;
    const oy = owner.bodySprite.y;
    const awayX = x - ox;
    const awayY = y - oy;
    const awayLen = Math.hypot(awayX, awayY);
    if (awayLen > 0.001) {
      const ux = awayX / awayLen;
      const uy = awayY / awayLen;
      let dist = Math.max(awayLen, clearOfOwner);
      while (dist > awayLen && this.spawnPointBlocked(ox + ux * dist, oy + uy * dist)) {
        dist -= 6;
      }
      x = ox + ux * dist;
      y = oy + uy * dist;
    }

    const randAirDrag = (opts.frictionAir ?? 0.002) * Phaser.Math.FloatBetween(0.85, 1.3);
    const sprite = this.matter.add.image(x, y, opts.tex, undefined, {
      shape: shapeOpt,
      density: opts.density ?? 0.003,
      restitution: opts.restitution ?? 0.1,
      friction: opts.friction ?? 0.1,
      frictionAir: randAirDrag,
      ignoreGravity: opts.ignoreGravity ?? false,
      sleepThreshold: Infinity,
      label: `proj_${kind}`,
    });
    sprite.setDisplaySize(opts.w, opts.h);
    sprite.setDepth(20);
    sprite.setRotation(Math.atan2(vy, vx));
    sprite.setVelocity(vx, vy);
    if (opts.angularVel) {
      sprite.setAngularVelocity(
        opts.angularVel + Phaser.Math.FloatBetween(-0.02, 0.02) * STEP_VEL_SCALE
      );
    }

    sprite.setCollisionCategory(this.catProj);
    const canHitOwnerAfterArm =
      kind === 'plasma' || kind === 'boulder' || kind === 'piano';
    const collidesWithProjs =
      kind === 'boulder' ||
      kind === 'piano' ||
      kind === 'cage' ||
      kind === 'plasma' ||
      kind === 'rocket' ||
      kind === 'staff';
    const maskCats = canHitOwnerAfterArm
      ? [this.catTerrain, enemyCat, ownerCat]
      : [this.catTerrain, enemyCat];
    if (collidesWithProjs) maskCats.push(this.catProj);
    sprite.setCollidesWith(maskCats);

    const proj: Projectile = {
      sprite,
      ownerId: owner.id,
      kind,
      damage: opts.damage ?? spec.damage,
      knockback: spec.knockback,
      prevX: x,
      prevY: y,
      ttlMs: opts.ttlMs ?? 3000,
      armDelayMs: canHitOwnerAfterArm ? 220 : 0,
      pierceLeft: opts.pierce ?? 0,
      homing: opts.homing ?? false,
      bounces: 0,
      hitIds: new Set<number>(),
      gravityScale: opts.gravityScale ?? 1,
      heavy: opts.heavy ?? (kind === 'piano' || kind === 'boulder'),
      destroyed: false,
    };
    this.projectiles.push(proj);
    const body = sprite.body as MatterJS.BodyType;
    this.bodyToProj.set(body.id, proj);
  }

  /** True when a point sits inside static terrain or one of the breakable blocks. */
  private spawnPointBlocked(x: number, y: number): boolean {
    const world = this.matter.world.localWorld as unknown as MatterJS.CompositeType;
    const hits = this.matter.query.point(this.matter.composite.allBodies(world), { x, y }) as MatterJS.BodyType[];
    return hits.some((b) => b.isStatic || this.bodyToBlock.has(b.id));
  }

  private triggerMuzzleFlash(
    f: Fighter,
    x: number,
    y: number,
    color: number,
    radius: number
  ): void {
    f.flashMs = 85;
    f.flashSprite
      .setPosition(x, y)
      .setDisplaySize(radius * 2, radius * 2)
      .setTint(color)
      .setAlpha(1)
      .setVisible(true);
  }

  private spawnBurst(x: number, y: number, color: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const slot = this.particlePool[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % PARTICLE_POOL_SIZE;
      const ang = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 190;
      const life = 260 + Math.random() * 170;
      slot.active = true;
      slot.vx = Math.cos(ang) * spd;
      slot.vy = Math.sin(ang) * spd - 40;
      slot.lifeMs = life;
      slot.maxLifeMs = life;
      slot.sprite
        .setPosition(x, y)
        .setTint(color)
        .setAlpha(1)
        .setActive(true)
        .setVisible(true);
    }
  }

  /**
   * Per-body gravity for projectiles.
   *
   * Matter pulls every dynamic body with the world gravity, so lighter-than-his
   * rounds (a sidearm slug, a rocket) get the difference subtracted back each
   * substep and heavy objects (piano, boulder) fall with their full weight.
   */
  private applyProjectileGravity(): void {
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (p.destroyed || p.gravityScale >= 1) continue;
      const body = p.sprite.body as MatterJS.BodyType;
      if (body.isSleeping) continue;
      this.matter.body.applyForce(body, body.position, {
        x: 0,
        y: projectileGravityCompensation(body.mass, GRAVITY_Y, p.gravityScale),
      });
    }
  }

  private updateProjectiles(dtMs: number): void {
    const halfPlayer = PLAYER_SIZE * 0.47;
    const halfBlock = BLOCK_SIZE * 0.48;

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (p.destroyed) {
        const last = this.projectiles.length - 1;
        if (i !== last) this.projectiles[i] = this.projectiles[last];
        this.projectiles.pop();
        continue;
      }
      if (p.armDelayMs > 0) p.armDelayMs -= dtMs;
      p.ttlMs -= dtMs;

      // Crystal Staff: steer the round toward the opponent with a capped turn
      // rate, so it can be outrun around cover but not simply sidestepped.
      if (p.homing && !p.destroyed) {
        const target = p.ownerId === 1 ? this.p2 : this.p1;
        const hBody = p.sprite.body as MatterJS.BodyType;
        const dx = target.bodySprite.x - hBody.position.x;
        const dy = target.bodySprite.y - hBody.position.y;
        if (!target.dead && Math.hypot(dx, dy) > 4) {
          const speed = Math.hypot(hBody.velocity.x, hBody.velocity.y) || 9.2;
          const current = Math.atan2(hBody.velocity.y, hBody.velocity.x);
          const desired = Math.atan2(dy, dx);
          const maxTurn = (3.6 * dtMs) / 1000;
          const turn = Phaser.Math.Clamp(
            Phaser.Math.Angle.Wrap(desired - current),
            -maxTurn,
            maxTurn
          );
          const nextAngle = current + turn;
          this.matter.body.setVelocity(hBody, {
            x: Math.cos(nextAngle) * speed,
            y: Math.sin(nextAngle) * speed,
          });
          p.sprite.setRotation(nextAngle);
          if (Math.random() < 0.35) {
            this.spawnBurst(p.sprite.x, p.sprite.y, COLORS.SHIELD_CYAN, 1);
          }
        }
      }

      // Heavy round objects roll instead of sliding: keep spin matched to travel.
      if (!p.destroyed && p.heavy) {
        const hBody = p.sprite.body as MatterJS.BodyType;
        if (!hBody.isSleeping) {
          const vx = hBody.velocity.x;
          const vy = hBody.velocity.y;
          if (Math.hypot(vx, vy) > 0.8) {
            const radius = (p.sprite.displayWidth + p.sprite.displayHeight) * 0.25;
            this.matter.body.setAngularVelocity(
              hBody,
              (vx / Math.max(8, radius)) * STEP_VEL_SCALE
            );
          }
        }
      }

      // Gentle wind nudge on airborne physical projectiles
      if (
        !p.destroyed &&
        (p.kind === 'boulder' || p.kind === 'cage' || p.kind === 'piano' || p.kind === 'plasma')
      ) {
        const projBody = p.sprite.body as MatterJS.BodyType;
        const windScale = p.kind === 'piano' ? 0.0005 : p.kind === 'boulder' ? 0.0007 : 0.0012;
        this.matter.body.applyForce(projBody, projBody.position, {
          x: this.windState.currentVx * windScale,
          y: 0,
        });
      }

      // Swept anti-tunneling check for fast linear projectiles
      const cx = p.sprite.x;
      const cy = p.sprite.y;
      if (
        (p.kind === 'sniper' || p.kind === 'smg' || p.kind === 'handgun' || p.kind === 'rocket') &&
        Math.hypot(cx - p.prevX, cy - p.prevY) > 8
      ) {
        const projBody = p.sprite.body as MatterJS.BodyType;
        const enemy = p.ownerId === 1 ? this.p2 : this.p1;
        let earliestT = 2;
        let earliestBody: MatterJS.BodyType | null = null;

        if (!enemy.dead) {
          const tF = segmentIntersectsAABB(
            p.prevX,
            p.prevY,
            cx,
            cy,
            enemy.bodySprite.x,
            enemy.bodySprite.y,
            halfPlayer,
            halfPlayer
          );
          if (tF !== null && tF < earliestT) {
            earliestT = tF;
            earliestBody = enemy.bodySprite.body as MatterJS.BodyType;
          }
        }

        for (let b = 0; b < this.blocks.length; b++) {
          const tb = this.blocks[b];
          if (tb.destroyed) continue;
          const tB = segmentIntersectsAABB(
            p.prevX,
            p.prevY,
            cx,
            cy,
            tb.sprite.x,
            tb.sprite.y,
            halfBlock,
            halfBlock
          );
          if (tB !== null && tB < earliestT) {
            earliestT = tB;
            earliestBody = tb.sprite.body as MatterJS.BodyType;
          }
        }

        if (earliestBody) {
          this.checkProjectileCollision(projBody, earliestBody);
        } else if (
          cx <= 0 ||
          cx >= GAME_WIDTH ||
          cy >= GAME_HEIGHT - GROUND_HEIGHT ||
          cy <= -150
        ) {
          if (p.kind === 'rocket') {
            this.detonateRocket(p);
          } else {
            this.spawnBurst(
              Math.max(4, Math.min(GAME_WIDTH - 4, cx)),
              Math.min(GAME_HEIGHT - GROUND_HEIGHT - 2, cy),
              p.kind === 'smg' ? COLORS.SHIELD_CYAN : 0xffe442,
              4
            );
            this.destroyProjectile(p);
          }
        }
      }

      if (!p.destroyed) {
        p.prevX = p.sprite.x;
        p.prevY = p.sprite.y;
      }

      if (p.destroyed || p.ttlMs <= 0 || p.sprite.y > GAME_HEIGHT + 120) {
        if (!p.destroyed) this.destroyProjectile(p);
        const last = this.projectiles.length - 1;
        if (i !== last) this.projectiles[i] = this.projectiles[last];
        this.projectiles.pop();
      }
    }
  }

  private updateFlames(dtMs: number, dtSec: number): void {
    const enemyOf = (id: 1 | 2) => (id === 1 ? this.p2 : this.p1);
    const halfBlock = BLOCK_SIZE * 0.48;
    const halfPlayer = PLAYER_SIZE * 0.49;
    const flameDmg = WEAPON_SPECS.flamethrower.damage;
    const flameKb = WEAPON_SPECS.flamethrower.knockback;

    for (let i = 0; i < FLAME_POOL_SIZE; i++) {
      const fl = this.flamePool[i];
      if (!fl.active) continue;

      fl.lifeMs -= dtMs;
      if (fl.lifeMs <= 0) {
        fl.active = false;
        fl.sprite.setActive(false).setVisible(false);
        continue;
      }

      const nx = fl.sprite.x + (fl.vx + this.windState.currentVx * 60) * dtSec;
      const ny = fl.sprite.y + fl.vy * dtSec;
      if (ny >= GAME_HEIGHT - GROUND_HEIGHT || nx < 0 || nx > GAME_WIDTH) {
        fl.active = false;
        fl.sprite.setActive(false).setVisible(false);
        continue;
      }
      fl.sprite.setPosition(nx, ny).setAlpha(fl.lifeMs / fl.maxLifeMs);

      const target = enemyOf(fl.ownerId);
      const bit = target.id;
      if (
        !target.dead &&
        (fl.hitMask & bit) === 0 &&
        Math.abs(nx - target.bodySprite.x) < halfPlayer &&
        Math.abs(ny - target.bodySprite.y) < halfPlayer
      ) {
        fl.hitMask |= bit;
        target.burnMs = BURN_DURATION_MS;
        this.applyHitToFighter(target, flameDmg, Math.sign(fl.vx) * flameKb, -0.004);
      }

      for (let b = 0; b < this.blocks.length; b++) {
        const tb = this.blocks[b];
        if (tb.destroyed) continue;
        if (
          Math.abs(nx - tb.sprite.x) < halfBlock &&
          Math.abs(ny - tb.sprite.y) < halfBlock
        ) {
          this.damageBlock(tb, 2.5);
          fl.active = false;
          fl.sprite.setActive(false).setVisible(false);
          break;
        }
      }
    }
  }

  private updatePickups(dtMs: number): void {
    this.pickupSpawnMs -= dtMs;
    if (this.pickupSpawnMs <= 0 && this.pickups.length < 1) {
      // Drops are a rare treat: one on the floor at a time, roughly every 15-21s.
      this.pickupSpawnMs = Phaser.Math.Between(15000, 21000);
      const types: PickupType[] = ['shield', 'energy', 'medkit'];
      const type = types[Math.floor(Math.random() * types.length)];
      const tex =
        type === 'shield'
          ? 'pickup_shield'
          : type === 'energy'
            ? 'pickup_energy'
            : 'pickup_medkit';
      const intactBlocks = this.blocks.filter((b) => !b.destroyed);
      // Never drop a pickup on top of a fighter: it would sit over their face
      // (pickups draw above fighters) and can wedge without ever colliding.
      const clear = (candidate: number): boolean =>
        [this.p1, this.p2].every(
          (f) => Math.abs(f.body.position.x - candidate) > 110 || f.dead
        );
      let x = GAME_WIDTH / 2 + Phaser.Math.Between(-150, 150);
      if (intactBlocks.length > 0 && Math.random() < 0.8) {
        for (let attempt = 0; attempt < 8; attempt++) {
          const chosen = intactBlocks[Math.floor(Math.random() * intactBlocks.length)];
          const candidate = Math.max(
            64,
            Math.min(GAME_WIDTH - 64, chosen.sprite.x + Phaser.Math.Between(-18, 18))
          );
          if (clear(candidate)) {
            x = candidate;
            break;
          }
        }
      } else if (!clear(x)) {
        x = x < GAME_WIDTH / 2 ? GAME_WIDTH - 120 : 120;
      }
      const pickupShape =
        type === 'medkit'
          ? ({ type: 'rectangle', width: 34, height: 34 } as const)
          : ({ type: 'rectangle', width: 34, height: 24 } as const);
      const sprite = this.matter.add.image(x, -30, tex, undefined, {
        shape: pickupShape,
        chamfer: { radius: type === 'medkit' ? 2 : 8 },
        restitution: 0.35,
        friction: 0.4,
        density: 0.002,
        sleepThreshold: 45,
        label: `pickup_${type}`,
      });
      sprite.setScale(0.62);
      sprite.setDepth(19);
      sprite.setCollisionCategory(this.catPickup);
      sprite.setCollidesWith([this.catTerrain, this.catP1, this.catP2]);

      const entity: PickupEntity = {
        sprite,
        type,
        ttlMs: 16000,
        destroyed: false,
      };
      this.pickups.push(entity);
      this.bodyToPickup.set((sprite.body as MatterJS.BodyType).id, entity);
    }

    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const pk = this.pickups[i];
      if (pk.destroyed) {
        const last = this.pickups.length - 1;
        if (i !== last) this.pickups[i] = this.pickups[last];
        this.pickups.pop();
        continue;
      }
      // Keep pickup capsules gently upright so S/E/medkit icons remain crisp & readable
      const pBody = pk.sprite.body as MatterJS.BodyType;
      if (Math.abs(pBody.angle) > 0.02 || Math.abs(pBody.angularVelocity) > 0.01) {
        this.matter.body.setAngularVelocity(
          pBody,
          pBody.angularVelocity * 0.84 - pBody.angle * 0.075
        );
      }
      // Safety net: a pickup that spawns/lands overlapping a fighter without a
      // fresh collisionstart pair should still be collected (and stop covering
      // the fighter's face).
      for (const f of [this.p1, this.p2]) {
        if (pk.destroyed || f.dead) continue;
        const pb = pBody.bounds;
        const fb = f.body.bounds;
        const overlaps =
          pb.max.x > fb.min.x && pb.min.x < fb.max.x && pb.max.y > fb.min.y && pb.min.y < fb.max.y;
        if (overlaps) this.collectPickup(pk, f);
      }
      if (pk.destroyed) continue;

      pk.ttlMs -= dtMs;
      if (pk.ttlMs <= 0 || pk.sprite.y > GAME_HEIGHT + 80) {
        pk.destroyed = true;
        this.bodyToPickup.delete(pBody.id);
        pk.sprite.destroy();
        const last = this.pickups.length - 1;
        if (i !== last) this.pickups[i] = this.pickups[last];
        this.pickups.pop();
      }
    }
  }

  private updateParticles(dtSec: number): void {
    const dtMs = dtSec * 1000;
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const pt = this.particlePool[i];
      if (!pt.active) continue;
      pt.lifeMs -= dtMs;
      if (pt.lifeMs <= 0) {
        pt.active = false;
        pt.sprite.setActive(false).setVisible(false);
        continue;
      }
      pt.vy += 420 * dtSec;
      pt.sprite.x += pt.vx * dtSec;
      pt.sprite.y += pt.vy * dtSec;
      pt.sprite.setAlpha(pt.lifeMs / pt.maxLifeMs);
    }
  }

  private updateWeather(dtSec: number): void {
    if (!this.blueprint.hasSnowWeather) return;
    this.weatherGfx.clear();
    this.weatherGfx.fillStyle(COLORS.WHITE, 0.85);
    const windShift = this.windState.currentVx * 95;
    for (let i = 0; i < SNOW_COUNT; i++) {
      let x = this.snowX[i] + (this.snowVx[i] + windShift) * dtSec;
      let y = this.snowY[i] + this.snowVy[i] * dtSec;
      if (x < -120) x += GAME_WIDTH + 240;
      else if (x > GAME_WIDTH + 120) x -= GAME_WIDTH + 240;
      if (y > GAME_HEIGHT + 80) {
        y = -80;
        x = Math.random() * GAME_WIDTH;
      }
      this.snowX[i] = x;
      this.snowY[i] = y;
      this.weatherGfx.fillRect(x, y, 4, 4);
    }
  }

  private drawAimIndicator(): void {
    this.aimGfx.clear();
    if (this.roundEnded) return;
    this.drawFighterReticle(this.p1, COLORS.P1_LIGHT);
    this.drawFighterReticle(this.p2, COLORS.P2_LIGHT);
  }

  private drawFighterReticle(f: Fighter, accentColor: number): void {
    if (f.dead) return;
    const ang = f.aimAngle;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);

    // Subtle 2-pip sight line + outlined direction chevron for clear pure-keyboard
    // aiming. Both start past the barrel tip, so a long rifle or a piano never
    // swallows its own reticle.
    const reach = WEAPON_HAND_REAR + this.weaponDrawnWidth(f.weaponId);
    for (const dist of [reach + 6, reach + 18]) {
      const dx = f.bodySprite.x + cos * dist;
      const dy = f.bodySprite.y + sin * dist;
      this.aimGfx.fillStyle(COLORS.BLACK, 0.85);
      this.aimGfx.fillRect(dx - 3, dy - 3, 6, 6);
      this.aimGfx.fillStyle(accentColor, 0.95);
      this.aimGfx.fillRect(dx - 2, dy - 2, 4, 4);
    }

    const px = f.bodySprite.x + cos * (reach + 32);
    const py = f.bodySprite.y + sin * (reach + 32);
    const tipX = px + cos * 9;
    const tipY = py + sin * 9;
    const perpX = -sin * 6;
    const perpY = cos * 6;

    this.aimGfx.fillStyle(COLORS.BLACK, 1);
    this.aimGfx.fillTriangle(
      tipX + cos * 2.5,
      tipY + sin * 2.5,
      px - cos * 3 + perpX * 1.4,
      py - sin * 3 + perpY * 1.4,
      px - cos * 3 - perpX * 1.4,
      py - sin * 3 - perpY * 1.4
    );
    this.aimGfx.fillStyle(accentColor, 1);
    this.aimGfx.fillTriangle(tipX, tipY, px + perpX, py + perpY, px - perpX, py - perpY);
  }

  private drawHudIfDirty(): void {
    const barW = this.ui.barW;
    const p1HpW = this.p1.dead ? 0 : Math.round((barW * Math.max(0, this.p1.hp)) / PLAYER_MAX_HP);
    const p2HpW = this.p2.dead ? 0 : Math.round((barW * Math.max(0, this.p2.hp)) / PLAYER_MAX_HP);
    const p1GhostW = this.p1.dead
      ? 0
      : Math.round((barW * Math.max(0, this.p1.hpGhost)) / PLAYER_MAX_HP);
    const p2GhostW = this.p2.dead
      ? 0
      : Math.round((barW * Math.max(0, this.p2.hpGhost)) / PLAYER_MAX_HP);
    const e1 = getEnergyBarState(
      this.p1.energy,
      MAX_ENERGY,
      DASH_ENERGY_COST,
      this.p1.overdriveMs,
      OVERDRIVE_DURATION_MS
    );
    const e2 = getEnergyBarState(
      this.p2.energy,
      MAX_ENERGY,
      DASH_ENERGY_COST,
      this.p2.overdriveMs,
      OVERDRIVE_DURATION_MS
    );
    const p1EnergyW = Math.round(barW * e1.ratio);
    const p2EnergyW = Math.round(barW * e2.ratio);
    const p1Flash = this.p1.lowEnergyFlashMs > 0 ? 1 : 0;
    const p2Flash = this.p2.lowEnergyFlashMs > 0 ? 1 : 0;
    const key = `${p1HpW}:${p1GhostW}:${p2HpW}:${p2GhostW}:${p1EnergyW}:${e1.color}:${p1Flash}:${p2EnergyW}:${e2.color}:${p2Flash}`;
    if (key === this.lastHudKey) return;
    this.lastHudKey = key;

    this.hudGfx.clear();
    const { left, top, right, margin, hpH, energyH, pad, barW: uiBarW } = this.ui;
    const stackW = uiBarW + pad * 2;

    this.drawFighterHudStack(this.p1, left + margin, top + margin, uiBarW, hpH, energyH, pad, false);
    this.drawFighterHudStack(this.p2, right - margin - stackW, top + margin, uiBarW, hpH, energyH, pad, true);
  }

  private drawFighterHudStack(
    f: Fighter,
    x: number,
    y: number,
    barW: number,
    hpH: number,
    energyH: number,
    pad: number,
    rightAlign: boolean
  ): void {
    const totalW = barW + pad * 2;
    const totalH = hpH + energyH + pad * 3;
    const accent = f.id === 1 ? COLORS.P1_PRIMARY : COLORS.P2_PRIMARY;
    const accentLight = f.id === 1 ? COLORS.P1_LIGHT : COLORS.P2_LIGHT;

    // Panel: hard black frame, dark glass, a lit rim in the fighter's colour.
    this.hudGfx.fillStyle(f.lowEnergyFlashMs > 0 ? 0xff4242 : 0x05040a, 1);
    this.hudGfx.fillRect(x - 2, y - 2, totalW + 4, totalH + 4);
    this.hudGfx.fillStyle(0x14101f, 1);
    this.hudGfx.fillRect(x, y, totalW, totalH);
    this.hudGfx.fillGradientStyle(accentLight, accent, 0x14101f, 0x14101f, 0.85, 0.85, 1, 1);
    this.hudGfx.fillRect(x, y, totalW, Math.max(3, Math.round(hpH * 0.28)));

    const hpRatio = f.dead ? 0 : Math.max(0, f.hp / PLAYER_MAX_HP);
    const ghostRatio = f.dead ? 0 : Math.max(hpRatio, Math.min(1, f.hpGhost / PLAYER_MAX_HP));
    const hpColor = getHealthBarColor(hpRatio);

    // Health trough
    this.hudGfx.fillStyle(0x0a0712, 1);
    this.hudGfx.fillRect(x + pad, y + pad, barW, hpH);

    const ghostW = Math.round(barW * ghostRatio);
    if (ghostW > 0) {
      this.hudGfx.fillStyle(0xff7d7d, 0.85);
      const ghostX = rightAlign ? x + pad + (barW - ghostW) : x + pad;
      this.hudGfx.fillRect(ghostX, y + pad, ghostW, hpH);
    }

    const fillW = Math.round(barW * hpRatio);
    if (fillW > 0) {
      const drawX = rightAlign ? x + pad + (barW - fillW) : x + pad;
      this.hudGfx.fillGradientStyle(
        darkenHex(hpColor, 1.35),
        darkenHex(hpColor, 1.35),
        darkenHex(hpColor, 0.62),
        darkenHex(hpColor, 0.62),
        1,
        1,
        1,
        1
      );
      this.hudGfx.fillRect(drawX, y + pad, fillW, hpH);
      // Glass highlight along the top third of the fill.
      this.hudGfx.fillStyle(0xffffff, 0.32);
      this.hudGfx.fillRect(drawX, y + pad + 1, fillW, Math.max(1, Math.round(hpH * 0.22)));
    }

    // Segment ticks every 10% so damage is readable at a glance.
    for (let i = 1; i < 10; i++) {
      const tickX = x + pad + Math.round((barW * i) / 10);
      this.hudGfx.fillStyle(0x05040a, 0.55);
      this.hudGfx.fillRect(tickX, y + pad, 1, hpH);
    }

    const energyState = getEnergyBarState(
      f.energy,
      MAX_ENERGY,
      DASH_ENERGY_COST,
      f.overdriveMs,
      OVERDRIVE_DURATION_MS
    );
    const energyY = y + pad * 2 + hpH;
    this.hudGfx.fillStyle(0x0a0712, 1);
    this.hudGfx.fillRect(x + pad, energyY, barW, energyH);
    const energyW = Math.round(barW * energyState.ratio);
    if (energyW > 0) {
      const drawX = rightAlign ? x + pad + (barW - energyW) : x + pad;
      this.hudGfx.fillGradientStyle(
        darkenHex(energyState.color, 1.5),
        darkenHex(energyState.color, 1.5),
        darkenHex(energyState.color, 0.6),
        darkenHex(energyState.color, 0.6),
        1,
        1,
        1,
        1
      );
      this.hudGfx.fillRect(drawX, energyY, energyW, energyH);
      this.hudGfx.fillStyle(0xffffff, 0.4);
      this.hudGfx.fillRect(drawX, energyY, energyW, 1);
    }

    // Dash-threshold notch (28% mark) on Energy/Ammo bar
    const dashMarkOffset = Math.round(barW * (DASH_ENERGY_COST / MAX_ENERGY));
    const dashMarkX = rightAlign
      ? x + pad + (barW - dashMarkOffset) - 1
      : x + pad + dashMarkOffset - 1;
    this.hudGfx.fillStyle(accentLight, 0.9);
    this.hudGfx.fillRect(dashMarkX, energyY - 1, 2, energyH + 2);
  }

  private handleRoundEnd(outcome: 'p1' | 'p2' | 'draw'): void {
    this.roundEnded = true;
    this.koSlowMoMs = 360;
    document.body.dataset.state = 'roundover';

    if (outcome === 'p1') {
      this.p2.dead = true;
      this.p2.hp = 0;
      this.p1Score += 1;
      this.p1ScoreText.setText(String(this.p1Score));
    } else if (outcome === 'p2') {
      this.p1.dead = true;
      this.p1.hp = 0;
      this.p2Score += 1;
      this.p2ScoreText.setText(String(this.p2Score));
    } else {
      this.p1.dead = true;
      this.p2.dead = true;
      this.p1.hp = 0;
      this.p2.hp = 0;
    }

    this.lastHudKey = '';
    this.drawHudIfDirty();
    sound.win();

    const bannerLine =
      outcome === 'p1'
        ? 'PLAYER 1\nWINS'
        : outcome === 'p2'
          ? 'PLAYER 2\nWINS'
          : 'DRAW\nROUND';
    const bannerColor =
      outcome === 'p1'
        ? COLORS.P1_SCORE_HEX
        : outcome === 'p2'
          ? COLORS.P2_SCORE_HEX
          : '#ffffff';

    // Keep the KO banner in open air below the HUD row / arena badge.
    createPixelText(this, GAME_WIDTH / 2, GAME_HEIGHT * 0.42, bannerLine, {
      fontSize: 46,
      color: bannerColor,
      shadowOffset: 4,
      strokeThickness: 7,
    }).setDepth(420);

    this.syncBodyDataset();

    this.time.delayedCall(1500, () => {
      transitionWithShutter(this, 'ArenaScene', {
        p1Score: this.p1Score,
        p2Score: this.p2Score,
        lastArenaIndex: this.arenaIndex,
      });
    });
  }

  private syncBodyDataset(): void {
    const p1Hp = Math.round(this.p1.hp);
    const p2Hp = Math.round(this.p2.hp);
    const p1Energy = Math.round(this.p1.energy);
    const p2Energy = Math.round(this.p2.energy);
    const p1Aim = String(Math.round(Phaser.Math.RadToDeg(this.p1.aimAngle)));
    const p2Aim = String(Math.round(Phaser.Math.RadToDeg(this.p2.aimAngle)));
    const p1Y = Math.round(this.p1.bodySprite.y);
    const p2Y = Math.round(this.p2.bodySprite.y);
    const p1X = Math.round(this.p1.bodySprite.x);
    const p2X = Math.round(this.p2.bodySprite.x);
    const fps = Math.round(this.currentFps);
    const key = `${this.blueprint.id}:${p1Hp}:${p2Hp}:${p1Energy}:${p2Energy}:${this.p1Score}:${this.p2Score}:${this.p1.weaponId}:${this.p2.weaponId}:${p1Aim}:${p2Aim}:${p1X},${p1Y}:${p2X},${p2Y}:${fps}`;
    if (key === this.lastDatasetKey) return;
    this.lastDatasetKey = key;

    const ds = document.body.dataset;
    ds.arena = String(this.blueprint.id);
    ds.p1Hp = String(p1Hp);
    ds.p2Hp = String(p2Hp);
    ds.p1Energy = String(p1Energy);
    ds.p2Energy = String(p2Energy);
    ds.p1Score = String(this.p1Score);
    ds.p2Score = String(this.p2Score);
    ds.p1Weapon = this.p1.weaponId;
    ds.p2Weapon = this.p2.weaponId;
    ds.p1Aim = p1Aim;
    ds.p2Aim = p2Aim;
    ds.p1Pos = `${p1X},${p1Y}`;
    ds.p2Pos = `${p2X},${p2Y}`;
    ds.fps = String(fps);
  }
}
