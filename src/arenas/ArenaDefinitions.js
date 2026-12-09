/**
 * ARENA DEFINITIONS — 22-column x 12-row grid specs.
 *
 * Grid convention:
 *   col/row are tile indices, origin at (2px, 12px), tile = 58px.
 *   row 0 is the top of the playfield, row 11 the bottom.
 *   Terrain and blocks are declared as { col, row, w, h } rectangles.
 *
 * Chunk 1 ships AR-01/02/03 fully playable. Chunk 4 appends AR-04..AR-10 to
 * this same array; ArenaBuilder and ArenaManager need no changes.
 *
 * `spawns` are tile coordinates for fighter feet centre.
 * `killY` defaults to WORLD.KILL_Y; arenas may pull it in for tighter pits.
 */
export const ARENA_DEFINITIONS = [
  {
    id: 'AR-01',
    name: 'FLAT WOOD DECK',
    subtitle: 'Abandoned timber yard',
    accent: 0xa97b4b,
    icon: '☰',
    rotationWeight: 1,
    hazards: [],
    spawns: {
      1: { col: 5, row: 9 },
      2: { col: 16, row: 9 },
    },
    /** Static terrain strips. `ground: true` means it is walkable. */
    terrain: [
      { col: 0, row: 10, w: 22, h: 2, material: 'wood', texture: 'block_wood', kind: 'ground' },
      { col: 0, row: 0, w: 1, h: 10, material: 'wood', texture: 'block_wood', visible: false, kind: 'wall' },
      { col: 21, row: 0, w: 1, h: 10, material: 'wood', texture: 'block_wood', visible: false, kind: 'wall' },
    ],
    /** Destructible blocks. */
    blocks: [
      { col: 9, row: 8, w: 2, h: 2, material: 'wood', texture: 'block_wood' },
      { col: 13, row: 7, w: 1, h: 1, material: 'wood', texture: 'block_wood2' },
      { col: 3, row: 9, w: 1, h: 1, material: 'wood', texture: 'block_wood' },
      { col: 18, row: 9, w: 1, h: 1, material: 'wood', texture: 'block_wood2' },
    ],
    props: [{ col: 7, row: 9, type: 'crate' }],
    backdrop: { variant: 'yard', fogAlpha: 0.22 },
  },

  {
    id: 'AR-02',
    name: 'ICE V-CHASM',
    subtitle: 'Frozen reservoir break',
    accent: 0x6ba4cc,
    icon: '▲',
    rotationWeight: 1,
    hazards: ['ice'],
    spawns: {
      1: { col: 3, row: 9 },
      2: { col: 18, row: 9 },
    },
    terrain: [
      // Left ice shelf.
      { col: 0, row: 10, w: 7, h: 2, material: 'ice', texture: 'block_ice', kind: 'ground' },
      // Right ice shelf.
      { col: 15, row: 10, w: 7, h: 2, material: 'ice', texture: 'block_ice', kind: 'ground' },
      // Central collapsing plank bridge.
      { col: 7, row: 10, w: 8, h: 1, material: 'wood', texture: 'block_wood', kind: 'ground' },
      // Walls.
      { col: 0, row: 0, w: 1, h: 10, material: 'ice', texture: 'block_ice', visible: false, kind: 'wall' },
      { col: 21, row: 0, w: 1, h: 10, material: 'ice', texture: 'block_ice', visible: false, kind: 'wall' },
    ],
    blocks: [
      { col: 8, row: 9, w: 1, h: 1, material: 'ice', texture: 'block_ice2' },
      { col: 10, row: 8, w: 2, h: 1, material: 'ice', texture: 'block_ice' },
      { col: 13, row: 9, w: 1, h: 1, material: 'ice', texture: 'block_ice2' },
      { col: 5, row: 8, w: 1, h: 1, material: 'ice', texture: 'block_ice' },
      { col: 16, row: 8, w: 1, h: 1, material: 'ice', texture: 'block_ice2' },
    ],
    props: [],
    backdrop: { variant: 'tundra', fogAlpha: 0.26 },
  },

  {
    id: 'AR-03',
    name: 'WOOD PYRAMID',
    subtitle: 'Scaffold summit',
    accent: 0xb08a52,
    icon: '△',
    rotationWeight: 1,
    hazards: [],
    spawns: {
      1: { col: 4, row: 9 },
      2: { col: 17, row: 9 },
    },
    terrain: [
      { col: 0, row: 10, w: 22, h: 2, material: 'wood', texture: 'block_wood', kind: 'ground' },
      // Stepped pyramid: three wide terraces.
      { col: 7, row: 9, w: 8, h: 1, material: 'wood', texture: 'block_wood2', kind: 'ground' },
      { col: 8, row: 8, w: 6, h: 1, material: 'wood', texture: 'block_wood', kind: 'ground' },
      { col: 9, row: 7, w: 4, h: 1, material: 'wood', texture: 'block_wood2', kind: 'ground' },
      { col: 10, row: 6, w: 2, h: 1, material: 'wood', texture: 'block_wood', kind: 'ground' },
      // Walls.
      { col: 0, row: 0, w: 1, h: 10, material: 'wood', texture: 'block_wood', visible: false, kind: 'wall' },
      { col: 21, row: 0, w: 1, h: 10, material: 'wood', texture: 'block_wood', visible: false, kind: 'wall' },
    ],
    blocks: [
      { col: 2, row: 9, w: 1, h: 1, material: 'wood', texture: 'block_wood' },
      { col: 19, row: 9, w: 1, h: 1, material: 'wood', texture: 'block_wood' },
      { col: 6, row: 6, w: 1, h: 1, material: 'wood', texture: 'block_wood2' },
      { col: 15, row: 6, w: 1, h: 1, material: 'wood', texture: 'block_wood' },
      { col: 11, row: 4, w: 1, h: 1, material: 'wood', texture: 'block_wood2' },
    ],
    props: [{ col: 5, row: 9, type: 'crate' }],
    backdrop: { variant: 'yard', fogAlpha: 0.18 },
  },

  /* ================================================================== */
  /*  DEV PHYSICS LAB (spec 2.12) — never enters the match rotation.    */
  /* ================================================================== */
  {
    id: 'LAB-01',
    name: 'PHYSICS LAB',
    subtitle: 'Dev bench — materials, ramps, masses',
    accent: 0x7fb2c8,
    icon: '⚙',
    /** Excluded from the shuffle bag (ArenaManager filters on this). */
    devOnly: true,
    rotationWeight: 0,
    hazards: [],
    // Clear of the ramp foot (cols 1-9) and the far ledge.
    spawns: {
      1: { col: 2, row: 9 },
      2: { col: 19, row: 9 },
    },
    terrain: [
      // ---- Floor: four material bands across the FULL width. ----
      // Nothing obstructs the floor lane, so stopping distance can be measured
      // by accelerating and releasing anywhere on the band.
      { col: 0, row: 10, w: 6, h: 2, material: 'wood', texture: 'block_wood', kind: 'ground' },
      { col: 6, row: 10, w: 5, h: 2, material: 'ice', texture: 'block_ice', kind: 'ground' },
      { col: 11, row: 10, w: 5, h: 2, material: 'snow', texture: 'block_snow', kind: 'ground' },
      { col: 16, row: 10, w: 6, h: 2, material: 'stone', texture: 'block_stone', kind: 'ground' },

      // ---- Raised test course ------------------------------------------
      // 26.6 degree ice ramp: a real ramp that starts on the floor and rises
      // 4 tiles (232px) over an 8 tile run (464px). Rises 2:1 which measures
      // 26.6 degrees exactly, matching the spec's slope test.
      /**
       * Ice ramp, cols 15-19, rising from the stone band up to the far ledge.
       *
       * Deliberately on the RIGHT half: the wood/ice/snow/stone floor lane on
       * the left stays completely flat so stopping distance can be measured
       * without a ramp foot in the way.
       */
      {
        col: 15,
        row: 7,
        w: 6,
        h: 1,
        material: 'ice',
        texture: 'block_ice',
        kind: 'ground',
        angle: -26.6,
        offsetX: 0,
        offsetY: 4,
      },
      // 2-tile step up from the ramp head (a fighter must jump it).
      { col: 11, row: 5, w: 2, h: 2, material: 'stone', texture: 'block_stone', kind: 'ground' },
      // Landing shelf, 6 tiles left of the step: the gap the jump must clear.
      { col: 4, row: 5, w: 4, h: 1, material: 'wood', texture: 'block_wood', kind: 'ground' },

      // Walls.
      { col: 0, row: 0, w: 1, h: 10, material: 'stone', texture: 'block_stone', visible: false, kind: 'wall' },
      { col: 21, row: 0, w: 1, h: 10, material: 'stone', texture: 'block_stone', visible: false, kind: 'wall' },
    ],
    blocks: [],
    /**
     * Mass bench, on the upper deck. Deliberately NOT on the floor: the floor
     * lane must stay clear so stopping distance can be measured by sliding
     * through a band without clipping a prop.
     */
    props: [
      // Mass bench, sitting on the flat shelf at row 5 (cols 4-7).
      { col: 4, row: 4, type: 'crate' },
      { col: 5, row: 4, type: 'largeCrate' },
      { col: 6, row: 4, type: 'piano' },
      // The boulder starts at the step top so it can be rolled down the ramp.
      { col: 12, row: 4, type: 'boulder' },
    ],
    backdrop: { variant: 'tundra', fogAlpha: 0.12 },
  },
];

/** Lookup by id. */
export function getArenaDef(id) {
  return ARENA_DEFINITIONS.find((a) => a.id === id) ?? ARENA_DEFINITIONS[0];
}

/**
 * IDs in declaration order (used by ArenaManager's shuffle bag).
 * Dev-only arenas are excluded so the lab never appears in a real match.
 */
export const ARENA_IDS = ARENA_DEFINITIONS.filter((a) => !a.devOnly).map((a) => a.id);

/** Every id including dev arenas — used by the dev overlay's arena jump. */
export const ALL_ARENA_IDS = ARENA_DEFINITIONS.map((a) => a.id);
