import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_WEAPON_IDS,
  COLORS,
  DASH_ENERGY_COST,
  MAX_ENERGY,
  OVERDRIVE_DURATION_MS,
  WEAPON_SPECS,
  ENERGY_DELAY_MAX_MS,
  ENERGY_DELAY_MIN_MS,
  ENERGY_IDLE_MULTIPLIER,
  ENERGY_REGEN_MAX,
  ENERGY_REGEN_MIN,
} from './constants';
import {
  ARENAS,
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
  pickRandomArenaIndex,
  pickRandomWeaponId,
  computeWeightSquash,
  projectileGravityCompensation,
  resolveKeyboardAimTarget,
  segmentIntersectsAABB,
  updateKeyboardAimState,
} from './rules';

test('all 12 weapons and 10 arenas are defined cleanly and DPS/weights/energy are balanced', () => {
  assert.equal(ALL_WEAPON_IDS.length, 12);
  assert.equal(ARENAS.length, 10);
  for (const id of ALL_WEAPON_IDS) {
    const spec = WEAPON_SPECS[id];
    const dps = (spec.damage * 1000) / spec.cooldownMs;
    assert.ok(dps >= 24 && dps <= 42, `${id} DPS ${dps.toFixed(1)} out of balanced range`);
    assert.ok(spec.weight >= 0.9 && spec.weight <= 1.2, `${id} weight out of range`);
    assert.ok(
      spec.energyCost > 0 && spec.energyCost <= 45,
      `${id} energyCost ${spec.energyCost} out of range`
    );
  }
  for (let i = 0; i < ARENAS.length; i++) {
    const a = ARENAS[i];
    assert.equal(a.id, i + 1);
    assert.ok(a.blocks.length > 0);
    for (const b of a.blocks) {
      assert.ok(b.col >= 0 && b.col <= 21, `Arena ${a.id} col ${b.col} out of 22-col range`);
      assert.ok(b.rowFromBottom >= 0 && b.rowFromBottom <= 10);
    }
  }
});

test('per-weapon ammo recharge is derived from cost/cooldown/weight', () => {
  for (const id of ALL_WEAPON_IDS) {
    const spec = WEAPON_SPECS[id];
    const profile = deriveEnergyProfile(spec);
    const discharge = (spec.energyCost * 1000) / spec.cooldownMs;

    // Recovery must stay inside a sane band for both the ammo and dash budgets.
    assert.ok(
      profile.regenPerSec >= ENERGY_REGEN_MIN && profile.regenPerSec <= ENERGY_REGEN_MAX,
      `${id} regen ${profile.regenPerSec} out of range`
    );
    assert.ok(
      profile.regenDelayMs >= ENERGY_DELAY_MIN_MS && profile.regenDelayMs <= ENERGY_DELAY_MAX_MS,
      `${id} regen delay ${profile.regenDelayMs} out of range`
    );

    // Holding fire must always out-spend recharge, even standing still.
    const idleRegen = profile.regenPerSec * ENERGY_IDLE_MULTIPLIER;
    assert.ok(
      discharge > idleRegen,
      `${id} recharges faster than it discharges (${discharge.toFixed(1)} vs ${idleRegen.toFixed(1)})`
    );

    // ...but never by so much that a weapon starves or refills absurdly fast.
    const margin = discharge / profile.regenPerSec;
    assert.ok(
      margin >= 1.15 && margin <= 1.45,
      `${id} drain margin ${margin.toFixed(2)} outside 1.15..1.45`
    );
    const fullRefillSec = MAX_ENERGY / profile.regenPerSec;
    assert.ok(
      fullRefillSec >= 2.9 && fullRefillSec <= 4.9,
      `${id} full refill ${fullRefillSec.toFixed(1)}s outside 2.9..4.9s`
    );

    // Recovery pause tracks the weapon's cadence: spray restarts fast, heavy
    // single-shot weapons take noticeably longer.
    if (spec.cooldownMs < 300) {
      assert.ok(profile.regenDelayMs <= 110, `${id} spray delay too slow`);
    }
    if (spec.cooldownMs >= 900) {
      assert.ok(profile.regenDelayMs >= 200, `${id} heavy delay too quick`);
    }
  }

  // Heavier weapons keep a smaller discharge deficit than light ones.
  const light = deriveEnergyProfile(WEAPON_SPECS.jet).regenDelayMs;
  const heavy = deriveEnergyProfile(WEAPON_SPECS.piano).regenDelayMs;
  assert.ok(heavy > light, 'heavy weapons should recover later than light ones');
});

test('every weapon has its own firing archetype (no shared mechanics)', () => {
  const archetypes = ALL_WEAPON_IDS.map((id) => WEAPON_SPECS[id].archetype);
  assert.equal(new Set(archetypes).size, ALL_WEAPON_IDS.length);
  for (const id of ALL_WEAPON_IDS) {
    const spec = WEAPON_SPECS[id];
    assert.ok(spec.tagline.length > 0, `${id} needs a HUD tagline`);
    assert.ok(spec.tagline.length <= 18, `${id} tagline too long for the HUD`);
    assert.ok(spec.name.length > 0, `${id} needs a display name`);
  }
});

test('arena #5, #6, #9 exact structural counts match blueprints', () => {
  const arena5 = ARENAS[4];
  assert.equal(arena5.hasSnowWeather, true);
  // 2 + 5 + 1 + 6 + 1 + 5 + 2 = 22 cols spanned
  const bridge5 = arena5.blocks.filter((b) => b.bridgeGroup?.startsWith('span_'));
  assert.equal(bridge5.length, 16); // 5 + 6 + 5

  const arena6 = ARENAS[5];
  const distinctCols = new Set(arena6.blocks.map((b) => b.col));
  assert.equal(distinctCols.size, 7);

  const arena9 = ARENAS[8];
  const centerGap = arena9.blocks.filter((b) => b.col >= 4 && b.col <= 17);
  assert.equal(centerGap.length, 0);
});

test('health bar color transitions from lime green to red to black', () => {
  assert.equal(getHealthBarColor(1), 0x5be338);
  assert.equal(getHealthBarColor(0), 0x000000);
  assert.equal(getHealthBarColor(-0.5), 0x000000);
  const mid = getHealthBarColor(0.6);
  assert.equal(mid, 0xbec92d);
  const low = getHealthBarColor(0.15);
  assert.equal(low, 0xe62b2b);
});

test('unified energy bar switches between low-energy blue, dash-ready cyan, and yellow overdrive', () => {
  const low = getEnergyBarState(15, MAX_ENERGY, DASH_ENERGY_COST, 0, OVERDRIVE_DURATION_MS);
  assert.equal(low.isReady, false);
  assert.equal(low.isOverdrive, false);
  assert.equal(low.color, COLORS.DASH_CHARGING);

  const mid = getEnergyBarState(35, MAX_ENERGY, DASH_ENERGY_COST, 0, OVERDRIVE_DURATION_MS);
  assert.equal(mid.isReady, true);
  assert.equal(mid.color, COLORS.DASH_MID);

  const full = getEnergyBarState(85, MAX_ENERGY, DASH_ENERGY_COST, 0, OVERDRIVE_DURATION_MS);
  assert.equal(full.isReady, true);
  assert.equal(full.color, COLORS.DASH_READY);

  const overdrive = getEnergyBarState(0, MAX_ENERGY, DASH_ENERGY_COST, 2750, OVERDRIVE_DURATION_MS);
  assert.equal(overdrive.isReady, true);
  assert.equal(overdrive.isOverdrive, true);
  assert.equal(overdrive.ratio, 0.5);

  // Energy regen respects delay and overdrive refill
  const delayed = computeEnergyStep({
    energy: 40,
    regenDelayMs: 120,
    dtMs: 50,
    overdriveMs: 0,
    isGrounded: true,
    isMoving: false,
  });
  assert.equal(delayed.nextEnergy, 40);
  assert.equal(delayed.nextRegenDelayMs, 70);

  const regen = computeEnergyStep({
    energy: 40,
    regenDelayMs: 0,
    dtMs: 500,
    overdriveMs: 0,
    isGrounded: true,
    isMoving: false,
  });
  assert.ok(regen.nextEnergy > 50);
});

test('pure-keyboard 8-way aiming resolves all directions and latches diagonal release cleanly', () => {
  const deg = (rad: number) => Math.round((rad * 180) / Math.PI);

  assert.equal(
    deg(
      resolveKeyboardAimTarget({
        facing: 1,
        moveDir: 0,
        upHeld: false,
        downHeld: false,
        bodyAngleRad: 0,
        diagMemoryVert: 0,
        diagMemoryMs: 0,
      })
    ),
    0
  );
  assert.equal(
    deg(
      resolveKeyboardAimTarget({
        facing: -1,
        moveDir: 0,
        upHeld: false,
        downHeld: false,
        bodyAngleRad: 0,
        diagMemoryVert: 0,
        diagMemoryMs: 0,
      })
    ),
    180
  );
  assert.equal(
    deg(
      resolveKeyboardAimTarget({
        facing: 1,
        moveDir: 1,
        upHeld: true,
        downHeld: false,
        bodyAngleRad: 0,
        diagMemoryVert: 0,
        diagMemoryMs: 0,
      })
    ),
    -38
  );
  assert.equal(
    deg(
      resolveKeyboardAimTarget({
        facing: -1,
        moveDir: -1,
        upHeld: true,
        downHeld: false,
        bodyAngleRad: 0,
        diagMemoryVert: 0,
        diagMemoryMs: 0,
      })
    ),
    -142
  );
  assert.equal(
    deg(
      resolveKeyboardAimTarget({
        facing: 1,
        moveDir: 0,
        upHeld: true,
        downHeld: false,
        bodyAngleRad: 0,
        diagMemoryVert: 0,
        diagMemoryMs: 0,
      })
    ),
    -90
  );
  assert.equal(
    deg(
      resolveKeyboardAimTarget({
        facing: -1,
        moveDir: -1,
        upHeld: false,
        downHeld: true,
        bodyAngleRad: 0,
        diagMemoryVert: 0,
        diagMemoryMs: 0,
      })
    ),
    142
  );
  assert.equal(
    deg(
      resolveKeyboardAimTarget({
        facing: 1,
        moveDir: 0,
        upHeld: false,
        downHeld: true,
        bodyAngleRad: 0,
        diagMemoryVert: 0,
        diagMemoryMs: 0,
      })
    ),
    90
  );

  // Holding Up+Right then releasing Up retains -38 deg diagonal latch during 155ms window
  let aimState = updateKeyboardAimState(
    { angle: 0, diagMemoryDir: 0, diagMemoryVert: 0, diagMemoryMs: 0 },
    { facing: 1, moveDir: 1, upHeld: true, downHeld: false, bodyAngleRad: 0, dtMs: 60 }
  );
  assert.equal(deg(aimState.angle), -38);
  aimState = updateKeyboardAimState(aimState, {
    facing: 1,
    moveDir: 1,
    upHeld: false,
    downHeld: false,
    bodyAngleRad: 0,
    dtMs: 40,
  });
  assert.equal(deg(aimState.angle), -38);
});

test('jump triggers crisply on press and cuts upward velocity on early release', () => {
  const press = computeJumpHoldStep(0, 16, true, true, true, false);
  assert.equal(press.triggerInitialJump, true);
  assert.equal(press.sustainBoost, false);

  const holdAir = computeJumpHoldStep(150, 16, false, true, false, true);
  assert.equal(holdAir.sustainBoost, false);
  assert.equal(holdAir.triggerChargedJump, false);

  const releaseEarly = computeJumpHoldStep(120, 16, false, false, false, true);
  assert.equal(releaseEarly.cutEarly, true);
  assert.equal(releaseEarly.nextHoldMs, 0);

  // A one-frame tap must still fire (up released before the next step).
  const tap = computeJumpHoldStep(0, 11, true, false, true, false);
  assert.equal(tap.triggerInitialJump, true);
  assert.equal(tap.cutEarly, false);
});

test('movement accelerates, brakes, carries weight and treats ice as slippery', () => {
  const startMove = computeMovementStep({
    moveDir: 1,
    downHeld: false,
    vx: 0,
    vy: 0,
    isGrounded: true,
    surface: 'solid',
    moveFactor: 1,
    hasExternalMomentum: false,
    weight: 1,
    dtMs: 16.667,
  });
  // One 16.7ms tick of ground acceleration (~2040 px/s²) is ~0.57 velocity units.
  assert.ok(startMove.nextVx >= 0.45 && startMove.nextVx <= 0.75, `accel ${startMove.nextVx}`);

  // Heavier weight accelerates slightly slower and carries more ground momentum
  const heavyStart = computeMovementStep({
    moveDir: 1,
    downHeld: false,
    vx: 0,
    vy: 0,
    isGrounded: true,
    surface: 'solid',
    moveFactor: 1,
    hasExternalMomentum: false,
    weight: 1.15,
    dtMs: 16.667,
  });
  assert.ok(heavyStart.nextVx < startMove.nextVx);

  // Snap-turn reversal traction beats gentle acceleration
  const reversing = computeMovementStep({
    moveDir: -1,
    downHeld: false,
    vx: 6,
    vy: 0,
    isGrounded: true,
    surface: 'solid',
    moveFactor: 1,
    hasExternalMomentum: false,
    dtMs: 16.667,
  });
  // Turn-around adds traction: 6 u of speed is bled by more than a normal tick.
  assert.ok(reversing.nextVx < 5.2);
  assert.ok(reversing.nextVx > 4.0);

  // Air drag + wind drift affects mid-air coasting cleanly
  const highDragAir = computeMovementStep({
    moveDir: 0,
    downHeld: false,
    vx: 6,
    vy: 0,
    isGrounded: false,
    surface: 'solid',
    moveFactor: 1,
    hasExternalMomentum: false,
    airDragJitter: 0.015,
    windVx: 0,
    dtMs: 16.667,
  });
  const lowDragAir = computeMovementStep({
    moveDir: 0,
    downHeld: false,
    vx: 6,
    vy: 0,
    isGrounded: false,
    surface: 'solid',
    moveFactor: 1,
    hasExternalMomentum: false,
    airDragJitter: 0,
    windVx: 0,
    dtMs: 16.667,
  });
  assert.ok(highDragAir.nextVx <= lowDragAir.nextVx);

  // Holding right while dashing right preserves dash speed
  const dashing = computeMovementStep({
    moveDir: 1,
    downHeld: false,
    vx: 14,
    vy: 0,
    isGrounded: false,
    surface: 'solid',
    moveFactor: 1,
    hasExternalMomentum: true,
    dtMs: 16.667,
  });
  assert.equal(dashing.nextVx, 14);

  // Ice glides much longer than solid when idle
  const iceIdle = computeMovementStep({
    moveDir: 0,
    downHeld: false,
    vx: 5,
    vy: 0,
    isGrounded: true,
    surface: 'ice',
    moveFactor: 1,
    hasExternalMomentum: false,
    dtMs: 16.667,
  });
  const solidIdle = computeMovementStep({
    moveDir: 0,
    downHeld: false,
    vx: 5,
    vy: 0,
    isGrounded: true,
    surface: 'solid',
    moveFactor: 1,
    hasExternalMomentum: false,
    dtMs: 16.667,
  });
  assert.ok(iceIdle.nextVx > solidIdle.nextVx);
  // Crisp stopping traction prevents unintended gliding on solid ground
  assert.ok(solidIdle.nextVx < iceIdle.nextVx);
});

test('mass-weighted collision impact, Hooke joint stress, and wind gust updates behave cleanly', () => {
  const lightBlockHit = computeCollisionImpact(8, 6, 9);
  const heavyStoneHit = computeCollisionImpact(8, 22, 9);
  assert.ok(heavyStoneHit.damage > lightBlockHit.damage);
  assert.ok(heavyStoneHit.impulseScale > lightBlockHit.impulseScale);

  const heldJoint = computeJointStress(0, 0, 58, 4, 58, 12);
  assert.equal(heldJoint.snapped, false);
  const snappedJoint = computeJointStress(0, 0, 74, 0, 58, 12);
  assert.equal(snappedJoint.snapped, true);

  const wind = computeWindStep({ currentVx: 0, targetVx: 0, timerMs: 10 }, 20, 0.5, () => 0.9);
  assert.ok(wind.timerMs > 2000);
  assert.ok(wind.targetVx > 0.3);
  assert.ok(wind.currentVx > 0);
});

test('swept segment-AABB intersection catches high-speed shots crossing a box', () => {
  const tHit = segmentIntersectsAABB(0, 100, 100, 100, 50, 100, 20, 20);
  assert.ok(tHit !== null && Math.abs(tHit - 0.3) < 1e-6);
  const tMiss = segmentIntersectsAABB(0, 100, 100, 100, 50, 150, 20, 20);
  assert.equal(tMiss, null);
});

test('shield pill mitigates damage and knockback', () => {
  const normal = computeDamageAndKnockback(40, 0.1, false);
  const shielded = computeDamageAndKnockback(40, 0.1, true);
  assert.equal(normal.damage, 40);
  assert.ok(shielded.damage < normal.damage);
  assert.ok(shielded.knockback < normal.knockback);
});

test('round outcome detects HP depletion and abyss ring-outs', () => {
  assert.equal(checkRoundOutcome(50, 300, 80, 300), 'none');
  assert.equal(checkRoundOutcome(0, 300, 80, 300), 'p2');
  assert.equal(checkRoundOutcome(80, 300, 50, 800), 'p1');
  assert.equal(checkRoundOutcome(0, 300, 0, 300), 'draw');
});

test('random arena avoids immediate repeat and weapon picker returns valid ids', () => {
  const next = pickRandomArenaIndex(3, () => 0.31);
  assert.notEqual(next, 3);
  const w = pickRandomWeaponId(() => 0.5, 'laser');
  assert.notEqual(w, 'laser');
  assert.ok(ALL_WEAPON_IDS.includes(w));
});

test('Center-of-Mass static equilibrium topples overhanging ledges and stays steady on floor', () => {
  const center = computeEdgeEquilibrium({
    playerX: 261,
    supportMinX: 232,
    supportMaxX: 290,
    onSolidFloor: false,
  });
  assert.equal(center.hasSupport, true);
  assert.equal(center.slipVx, 0);
  assert.equal(center.tipAngleRad, 0);

  // Near left edge (<10px inside support) produces gentle teeter without falling
  const teeterLeft = computeEdgeEquilibrium({
    playerX: 236,
    supportMinX: 232,
    supportMaxX: 290,
    onSolidFloor: false,
  });
  assert.equal(teeterLeft.hasSupport, true);
  assert.equal(teeterLeft.slipVx, 0);
  assert.ok(teeterLeft.tipAngleRad < 0);

  // Overhanging past left edge triggers CoM loss of support and outward slip/tilt
  const overhangLeft = computeEdgeEquilibrium({
    playerX: 224,
    supportMinX: 232,
    supportMaxX: 290,
    onSolidFloor: false,
  });
  assert.equal(overhangLeft.hasSupport, false);
  assert.ok(overhangLeft.overhangPx > 4);
  assert.ok(overhangLeft.slipVx < -1.5);
  assert.ok(overhangLeft.tipAngleRad < -0.1);

  // Overhanging past right edge slips right
  const overhangRight = computeEdgeEquilibrium({
    playerX: 298,
    supportMinX: 232,
    supportMaxX: 290,
    onSolidFloor: false,
  });
  assert.equal(overhangRight.hasSupport, false);
  assert.ok(overhangRight.slipVx > 1.5);
  assert.ok(overhangRight.tipAngleRad > 0.1);

  // Solid bottom floor always supports
  const solidFloor = computeEdgeEquilibrium({
    playerX: 10,
    supportMinX: 232,
    supportMaxX: 290,
    onSolidFloor: true,
  });
  assert.equal(solidFloor.hasSupport, true);
});

test('vertical gravity force is strictly vector-independent of horizontal acceleration, and steep slopes slide', () => {
  // Vector independence: airborne extra gravity is identical whether moving or idle
  const idleFall = computeMovementStep({
    moveDir: 0,
    downHeld: false,
    vx: 0,
    vy: 4.5,
    isGrounded: false,
    surface: 'solid',
    moveFactor: 1,
    hasExternalMomentum: false,
    weight: 1.05,
    dtMs: 11.111,
  });
  const movingFall = computeMovementStep({
    moveDir: 1,
    downHeld: false,
    vx: 7.5,
    vy: 4.5,
    isGrounded: false,
    surface: 'solid',
    moveFactor: 1,
    hasExternalMomentum: false,
    weight: 1.05,
    dtMs: 11.111,
  });
  assert.equal(movingFall.extraGravity, idleFall.extraGravity);

  // Coulomb slope slide: on steep slope where tan(theta) > mu_s, body slides downhill
  const slopeSlide = computeMovementStep({
    moveDir: 0,
    downHeld: false,
    vx: 0,
    vy: 0,
    isGrounded: true,
    surface: 'snow', // muStatic = 0.52
    moveFactor: 1,
    hasExternalMomentum: false,
    groundNormalY: -0.78, // tan(theta) ~ 0.80 > 0.52
    groundSlopeSign: -1,
    dtMs: 11.111,
  });
  assert.ok(slopeSlide.nextVx < 0);

  // Quadratic aerodynamic drag causes higher proportional speed loss at high velocity
  const slowAir = computeMovementStep({
    moveDir: 0,
    downHeld: false,
    vx: 3,
    vy: 0,
    isGrounded: false,
    surface: 'solid',
    moveFactor: 1,
    hasExternalMomentum: false,
    dtMs: 16.667,
  });
  const fastAir = computeMovementStep({
    moveDir: 0,
    downHeld: false,
    vx: 10,
    vy: 0,
    isGrounded: false,
    surface: 'solid',
    moveFactor: 1,
    hasExternalMomentum: false,
    dtMs: 16.667,
  });
  assert.ok(1 - fastAir.nextVx / 10 > 1 - slowAir.nextVx / 3);
});

test('Physics Law 3 — 2D Newtonian Conservation of Momentum strictly conserves linear momentum', () => {
  // Test 1: Elastic head-on collision between equal masses swaps velocities
  const headOn = computeNewtonianMomentumTransfer({
    m1: 2.0,
    v1x: 5.0,
    v1y: 0,
    m2: 2.0,
    v2x: -3.0,
    v2y: 0,
    normalX: 1, // pointing from 1 toward 2
    normalY: 0,
    restitution: 1.0, // perfectly elastic
    friction: 0,
  });
  // Total initial momentum: 2.0*5.0 + 2.0*(-3.0) = 4.0
  const initialPx = 2.0 * 5.0 + 2.0 * -3.0;
  const nextPx = 2.0 * headOn.v1xNext + 2.0 * headOn.v2xNext;
  assert.ok(Math.abs(initialPx - nextPx) < 1e-9, 'Momentum must be conserved');
  assert.equal(Math.round(headOn.v1xNext), -3);
  assert.equal(Math.round(headOn.v2xNext), 5);

  // Test 2: Inelastic collision between fighter and heavy stone crate
  const crateBash = computeNewtonianMomentumTransfer({
    m1: 1.2, // fighter mass
    v1x: 8.0,
    v1y: 0,
    m2: 4.8, // heavy stone block mass
    v2x: 0,
    v2y: 0,
    normalX: 1,
    normalY: 0,
    restitution: 0.3,
    friction: 0.1,
  });
  const initP = 1.2 * 8.0 + 4.8 * 0; // 9.6
  const endP = 1.2 * crateBash.v1xNext + 4.8 * crateBash.v2xNext;
  assert.ok(Math.abs(initP - endP) < 1e-9, 'Momentum must be conserved');
  assert.ok(crateBash.v1xNext < 8.0, 'Fighter must slow down on impact');
  assert.ok(crateBash.v2xNext > 0, 'Crate must be accelerated forward');
  assert.ok(crateBash.kineticEnergyTransferred > 0);

  // Test 3: Separating bodies produce zero impulse
  const separating = computeNewtonianMomentumTransfer({
    m1: 1.0,
    v1x: -4.0,
    v1y: 0,
    m2: 1.0,
    v2x: 4.0,
    v2y: 0,
    normalX: 1,
    normalY: 0,
  });
  assert.equal(separating.impulse, 0);
  assert.equal(separating.v1xNext, -4.0);
  assert.equal(separating.v2xNext, 4.0);
});

test('arena hasGroundFloor is explicitly defined across all 10 arenas (Grounded: 1, 3, 7; Abyss: 2, 4, 5, 6, 8, 9, 10)', () => {
  const groundedIds = [1, 3, 7];
  for (const arena of ARENAS) {
    const shouldBeGrounded = groundedIds.includes(arena.id);
    assert.equal(
      arena.hasGroundFloor,
      shouldBeGrounded,
      `Arena ${arena.id} hasGroundFloor mismatch: expected ${shouldBeGrounded}, got ${arena.hasGroundFloor}`
    );
  }
});


test('per-body projectile gravity and weight crushing stay physical', () => {
  // A full-weight body gets no compensation, a floating one cancels gravity.
  assert.ok(projectileGravityCompensation(10, 1.9, 1) === 0);
  const float = projectileGravityCompensation(10, 1.9, 0);
  assert.ok(float < 0, 'floating rounds must be pushed back up');
  assert.equal(Math.round(float * 1000) / 1000, -0.019);
  // Half gravity sits between the two, and out-of-range input is clamped.
  const half = projectileGravityCompensation(10, 1.9, 0.5);
  assert.ok(half > float && half < 0, 'half gravity sits between floating and full weight');
  assert.ok(projectileGravityCompensation(10, 1.9, 4) === 0);

  // Heavier/faster impacts break blocks harder; stone shrugs off the most.
  const lightWood = computeWeightSquash({
    material: 'wood',
    mass: 4,
    impactSpeed: 6,
    dropPx: 20,
  });
  const heavyWood = computeWeightSquash({
    material: 'wood',
    mass: 40,
    impactSpeed: 14,
    dropPx: 120,
  });
  const heavyStone = computeWeightSquash({
    material: 'stone',
    mass: 40,
    impactSpeed: 14,
    dropPx: 120,
  });
  assert.ok(heavyWood > lightWood, 'a heavier slab must crush more');
  assert.ok(heavyStone < heavyWood, 'stone must resist weight damage');
  assert.ok(heavyWood <= 55, 'weight damage is capped so nothing is one-shot');
  assert.equal(
    computeWeightSquash({ material: 'wood', mass: 4, impactSpeed: 0, dropPx: 0 }),
    0
  );
});

test('grounded arenas are drawn more often than abyss stages, still at random', () => {
  const counts = new Map<number, number>();
  let seed = 0.123;
  const rng = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  const draws = 4000;
  for (let i = 0; i < draws; i++) {
    const idx = pickRandomArenaIndex(null, rng);
    counts.set(idx, (counts.get(idx) ?? 0) + 1);
  }
  let grounded = 0;
  let abyss = 0;
  for (const [idx, n] of counts) {
    if (ARENAS[idx].hasGroundFloor) grounded += n;
    else abyss += n;
  }
  const groundedArenas = ARENAS.filter((a) => a.hasGroundFloor).length;
  const abyssArenas = ARENAS.length - groundedArenas;
  const groundedPerArena = grounded / groundedArenas;
  const abyssPerArena = abyss / abyssArenas;
  assert.ok(
    groundedPerArena > abyssPerArena * 1.8,
    `grounded arenas should dominate (${groundedPerArena.toFixed(0)} vs ${abyssPerArena.toFixed(0)})`
  );
  for (const n of counts.values()) assert.ok(n > 0, 'every arena should still come up eventually');
});
