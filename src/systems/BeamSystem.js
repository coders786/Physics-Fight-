import { AIM_CONFIG, DAMAGE_CONFIG } from '../config/combatConfig.js';

/**
 * BEAM SYSTEM — every instantaneous or sustained hit-scan weapon (spec 3.4).
 *
 * Three beam shapes exist and all of them are resolved as a swept ray with a
 * terrain budget, so "how far does it reach" is one answer for all three:
 *
 *   laser  — 3 tiles max, −30% damage per tile, pierces fighters
 *   staff  — stops at the first solid thing, pushes instead of launching
 *   flame  — a cone: three rays at −18°, 0°, +18° with falloff over 150 px
 *
 * The system never writes HP. It collects hits and hands them to
 * CombatManager.applyDamage with a stable sourceId so a sustained beam cannot
 * double-hit the same fighter in one tick.
 */
/** True when (x, y) lies inside an axis-aligned Matter bounds rect. */
function pointInside(bounds, x, y) {
  return x >= bounds.min.x && x <= bounds.max.x && y >= bounds.min.y && y <= bounds.max.y;
}

export class BeamSystem {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics, combat, effects, audio, destruction, status, cages, weapons }
    /** Active beams (laser fire, staff push, flame stream). */
    this.active = [];
    this.stats = { fired: 0, hits: 0, cuts: 0 };
    this._sourceSeq = 0;
  }

  init() {
    return this;
  }

  /** Tile count that a ray length represents. */
  static tiles(px) {
    return px / 58;
  }

  /**
   * Cast one ray and return everything it touched in order.
   * @returns {{hits: Array<object>, endX: number, endY: number, tiles: number}}
   */
  cast(ray) {
    const {
      x1,
      y1,
      x2,
      y2,
      ownerId = 0,
      width = 4,
      maxTiles = 3,
      pierceTiles = 3,
      pierceFighters = true,
      ignoreOwner = true,
      includeProps = true,
    } = ray;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const length = Math.hypot(dx, dy);
    if (length < 0.001) return { hits: [], endX: x1, endY: y1, tiles: 0 };
    const ux = dx / length;
    const uy = dy / length;

    const all = this.$.physics?.world?.getAllBodies?.() ?? [];
    const segments = [];
    let remaining = Math.min(length, maxTiles * 58);
    let travelled = 0;

    // Walk the ray in tile-sized segments so terrain can be counted as tiles.
    let guard = 0;
    while (remaining > 0.01 && guard < 12) {
      guard += 1;
      const step = Math.min(remaining, 58);
      const sx = x1 + ux * travelled;
      const sy = y1 + uy * travelled;
      const ex = sx + ux * step;
      const ey = sy + uy * step;

      const candidates = all.filter((b) => {
        if (!b || b.ffKind === 'projectile') return false;
        if (ignoreOwner && b.ffPlayer === ownerId) return false;
        if (!includeProps && b.ffKind === 'prop') return false;
        if (b.ffKind === 'pickup' || b.ffKind === 'debris') return false;
        // A ground body the muzzle is standing INSIDE is not an obstacle. The
        // ray starts at the muzzle, and a fighter standing on the floor has
        // their centre within the top couple of pixels of the ground body.
        if (travelled === 0 && b.bounds && pointInside(b.bounds, sx, sy)) return false;
        return true;
      });

      const collisions = candidates.length
        ? this.$.physics.query.ray(candidates, { x: sx, y: sy }, { x: ex, y: ey }, width) ?? []
        : [];

      let cutThisSegment = 0;
      for (const c of collisions) {
        const body = c.body ?? c.bodyB ?? c.bodyA;
        if (!body) continue;
        const kind = this._classify(body, ownerId);
        segments.push({
          body,
          kind,
          tiles: travelled / 58,
          x: body.position.x,
          y: body.position.y,
          segmentStart: travelled,
          point: { x: c.point?.x ?? body.position.x, y: c.point?.y ?? body.position.y },
        });
        if (kind === 'block' || kind === 'prop' || kind === 'cage' || kind === 'terrain') {
          cutThisSegment += 1;
        }
      }

      travelled += step;
      remaining -= step;

      // Stage 4 will count tiles; chunks 1-3 just stop the ray on solid terrain.
      if (cutThisSegment > 0) {
        const solid = segments.find((s) => s.kind !== 'fighter');
        if (solid) {
          if (pierceTiles <= 0) break;
          if (segments.filter((s) => s.kind !== 'fighter').length > pierceTiles) break;
        }
      }
      if (!pierceFighters && segments.some((s) => s.kind === 'fighter')) break;
    }

    // Order by distance along the ray so pierce budgets apply in order.
    segments.sort((a, b) => a.segmentStart - b.segmentStart);
    const endDist = Math.min(travelled, length);
    return {
      hits: segments,
      endX: x1 + ux * endDist,
      endY: y1 + uy * endDist,
      tiles: endDist / 58,
      ux,
      uy,
    };
  }

  _classify(body, ownerId) {
    if (body.ffPlayer) return body.ffPlayer === ownerId ? 'self' : 'fighter';
    if (body.ffKind === 'cage') return body.ffCageOwner === ownerId ? 'cage_own' : 'cage';
    if (body.ffKind === 'block') return 'block';
    if (body.ffKind === 'prop') return 'prop';
    if (body.ffKind === 'terrain') return 'terrain';
    return 'other';
  }

  /**
   * Fire a laser. Applies damage in tick-sized chunks (5 ticks x 6) so total
   * damage is exact and shield rounding is visible on the HP bar.
   */
  fireLaser({ fighter, weapon, angle, aimAssist = 0 }) {
    const x1 = fighter.weapon?.muzzleX ?? fighter.x;
    const y1 = fighter.weapon?.muzzleY ?? fighter.y;
    const a = angle + aimAssist;
    const range = (weapon.pierceTiles + 0.5) * 58;
    const x2 = x1 + Math.cos(a) * range;
    const y2 = y1 + Math.sin(a) * range;

    this._sourceSeq += 1;
    const sourceId = `laser:${fighter.playerId}:${this._sourceSeq}`;
    const result = this.cast({
      x1, y1, x2, y2,
      ownerId: fighter.playerId,
      width: 6,
      maxTiles: 3,
      pierceTiles: weapon.pierceTiles,
      pierceFighters: true,
    });

    const beam = {
      kind: 'laser',
      sourceId,
      ownerId: fighter.playerId,
      x1, y1, endX: result.endX, endY: result.endY,
      hits: result.hits,
      weapon,
      angle: a,
      ageMs: 0,
      lifeMs: weapon.beamMs,
      damageApplied: new Set(),
    };
    this.active.push(beam);
    this.stats.fired += 1;

    // Show the beam and apply the burst immediately.
    this._drawBeam(beam);
    this._resolveLaserPulse(beam, 0);
    this.$.effects?.shake?.(1.4);
    this.$.audio?.play?.('laser_fire');
    return beam;
  }

  _resolveLaserPulse(beam, fromTick) {
    const weapon = beam.weapon;
    const perTick = weapon.damage / (weapon.ticks ?? 5);
    const tick = fromTick;
    for (const hit of beam.hits) {
      if (hit.kind !== 'fighter') continue;
      const fighter = this._fighterFor(hit.body);
      if (!fighter) continue;
      // Pierce budget: −30% per extra tile.
      const tileIndex = Math.floor(hit.tiles);
      const mult = Math.pow(weapon.pierceDamageMult ?? 0.7, tileIndex);
      const key = `${fighter.playerId}`;
      if (beam.damageApplied.has(key)) continue;
      beam.damageApplied.add(key);
      const dirX = beam.ux ?? Math.cos(beam.angle);
      const dirY = beam.uy ?? Math.sin(beam.angle);
      this.$.combat?.applyDamage(fighter, {
        sourceId: `${beam.sourceId}:${tick}`,
        attackerId: beam.ownerId,
        baseDamage: perTick * (weapon.ticks ?? 5) * mult,
        knockbackX: Math.sign(dirX) * weapon.knockback * mult,
        knockbackY: Math.sign(dirY) * Math.abs(weapon.knockback) * 0.25,
        type: 'laser',
        hitPoint: { x: hit.x, y: hit.y },
        hitStopMs: 18,
        shakeAmp: 1.2,
        dedupeClass: 'single',
        once: true,
      });
      this.stats.hits += 1;
    }
    // Terrain budget reporting for Chunk 4.
    const cuts = beam.hits.filter((h) => h.kind === 'block' || h.kind === 'prop').length;
    if (cuts) this.stats.cuts += cuts;
  }

  /** Staff push: a short, wide beam that shoves bodies instead of launching. */
  firePush({ fighter, weapon, angle }) {
    const x1 = fighter.weapon?.muzzleX ?? fighter.x;
    const y1 = fighter.weapon?.muzzleY ?? fighter.y;
    const range = 132;
    const x2 = x1 + Math.cos(angle) * range;
    const y2 = y1 + Math.sin(angle) * range;

    this._sourceSeq += 1;
    const sourceId = `staff:${fighter.playerId}:${this._sourceSeq}`;
    const result = this.cast({
      x1, y1, x2, y2,
      ownerId: fighter.playerId,
      width: 16,
      maxTiles: 3,
      pierceTiles: 0,
      pierceFighters: true,
    });

    const beam = {
      kind: 'staff',
      sourceId,
      ownerId: fighter.playerId,
      x1, y1, endX: result.endX, endY: result.endY,
      hits: result.hits,
      weapon,
      angle,
      ux: result.ux,
      uy: result.uy,
      ageMs: 0,
      lifeMs: weapon.beamMs,
      tickMs: 0,
      ticks: weapon.ticks ?? 9,
      ticksDone: 0,
    };
    this.active.push(beam);
    this.stats.fired += 1;
    this._drawBeam(beam, 0x9fe8f5, 10);
    this.$.audio?.play?.('staff_push');
    return beam;
  }

  /** Flamethrower: a cone made of three rays, applied on a 20 Hz tick. */
  fireCone({ fighter, weapon, angle }) {
    this._sourceSeq += 1;
    const sourceId = `flame:${fighter.playerId}:${this._sourceSeq}`;
    const x1 = fighter.weapon?.muzzleX ?? fighter.x;
    const y1 = fighter.weapon?.muzzleY ?? fighter.y;
    const half = (weapon.halfAngleDeg * Math.PI) / 180;

    const rays = [angle - half * 0.6, angle, angle + half * 0.6].map((a) =>
      this.cast({
        x1, y1,
        x2: x1 + Math.cos(a) * weapon.rangePx,
        y2: y1 + Math.sin(a) * weapon.rangePx,
        ownerId: fighter.playerId,
        width: 14,
        maxTiles: 3.2,
        pierceTiles: 1,
        pierceFighters: true,
      }),
    );

    this._coneSeq = (this._coneSeq ?? 0) + 1;
    const tickSourceId = `${sourceId}`;
    const ownerId = fighter.playerId;
    for (const ray of rays) {
      for (const hit of ray.hits) {
        if (hit.kind === 'prop') {
          // Flame does light structural damage to props/crates.
          this.$.destruction?.damageInRadius?.(hit.x, hit.y, 18, weapon.structuralDamage, 'flame');
          continue;
        }
        if (hit.kind !== 'fighter') continue;
        const target = this._fighterFor(hit.body);
        if (!target) continue;
        // Falloff by distance: full damage up close, 55% at max range.
        const dist = Math.hypot(hit.x - x1, hit.y - y1);
        const falloff = 1 - 0.45 * Math.min(1, dist / weapon.rangePx);
        this.$.combat?.applyDamage(target, {
          sourceId: `${tickSourceId}:${this.$.physics?.tick ?? 0}`,
          attackerId: ownerId,
          baseDamage: weapon.damage * falloff,
          knockbackX: (Math.cos(angle) >= 0 ? 1 : -1) * weapon.knockback,
          knockbackY: -weapon.knockbackLift,
          type: 'flame',
          hitPoint: { x: hit.x, y: hit.y },
          dedupeClass: 'continuous',
          once: false,
          noKnockback: false,
        });
        if (target.playerId !== ownerId) this.$.status?.apply(target, 'burn', {
          ownerId,
          sourceId: `${tickSourceId}:burn`,
        });
        this.stats.hits += 1;
      }
    }

    // Visual: a short-lived cone puff at the muzzle.
    this.$.effects?.ring?.(x1 + Math.cos(angle) * 60, y1 + Math.sin(angle) * 60, {
      startScale: 0.4,
      endScale: 1.6,
      life: 130,
      alpha: 0.55,
      tint: 0xf2a23c,
    });
    return { sourceId, rays: rays.length };
  }

  _fighterFor(body) {
    if (!body?.ffPlayer) return null;
    const fighters = this.$.weapons?._fighters ?? this.$.fighters ?? [];
    return fighters.find((f) => f.playerId === body.ffPlayer && f.body === body)
      ?? fighters.find((f) => f.playerId === body.ffPlayer)
      ?? null;
  }

  _drawBeam(beam, colour = 0x63e6f2, thickness = 4) {
    const len = Math.hypot(beam.endX - beam.x1, beam.endY - beam.y1);
    const ang = Math.atan2(beam.endY - beam.y1, beam.endX - beam.x1);
    const rect = this.scene.add
      .rectangle(beam.x1, beam.y1, Math.max(2, len), thickness, colour, 0.85)
      .setOrigin(0, 0.5)
      .setRotation(ang);
    rect.setDepth((beam.kind === 'laser' ? 30 : 28));
    const glow = this.scene.add
      .rectangle(beam.x1, beam.y1, Math.max(2, len), thickness * 3.2, colour, 0.22)
      .setOrigin(0, 0.5)
      .setRotation(ang)
      .setBlendMode('ADD');
    glow.setDepth(29);
    beam.graphics = { rect, glow };
  }

  update(dt) {
    if (!this.active.length) return;
    const dtTicks = dt / (1000 / 60);
    const keep = [];
    for (const beam of this.active) {
      beam.ageMs += dt;

      if (beam.kind === 'staff') {
        beam.tickMs += dt;
        while (beam.tickMs >= 50 && beam.ticksDone < beam.ticks) {
          beam.tickMs -= 50;
          beam.ticksDone += 1;
          this._resolveStaffTick(beam);
        }
      }

      if (beam.graphics) {
        const t = 1 - Math.min(1, beam.ageMs / Math.max(1, beam.lifeMs));
        beam.graphics.rect?.setAlpha(0.85 * t);
        beam.graphics.glow?.setAlpha(0.22 * t);
      }

      if (beam.ageMs < beam.lifeMs) keep.push(beam);
      else {
        beam.graphics?.rect?.destroy();
        beam.graphics?.glow?.destroy();
      }
      void dtTicks;
    }
    this.active = keep;
  }

  _resolveStaffTick(beam) {
    const weapon = beam.weapon;
    for (const hit of beam.hits) {
      if (hit.kind !== 'fighter' && hit.kind !== 'prop') continue;
      const perTick = weapon.damage / beam.ticks;
      const dirX = beam.ux ?? Math.cos(beam.angle);
      const dirY = beam.uy ?? Math.sin(beam.angle);
      if (hit.kind === 'fighter') {
        const target = this._fighterFor(hit.body);
        if (!target) continue;
        this.$.combat?.applyDamage(target, {
          sourceId: `${beam.sourceId}:${beam.ticksDone}`,
          attackerId: beam.ownerId,
          baseDamage: perTick,
          knockbackX: Math.sign(dirX) * weapon.knockback,
          knockbackY: Math.sign(dirY) * weapon.knockback * 0.3,
          type: 'staff',
          hitPoint: { x: hit.x, y: hit.y },
          dedupeClass: 'single',
          once: true,
          silent: beam.ticksDone % 3 !== 0,
        });
      } else {
        // Push heavy bodies: real velocity so a boulder actually rolls.
        const body = hit.body;
        if (body && !body.isStatic) {
          this.scene.matter.body.setVelocity(body, {
            x: (body.velocity?.x ?? 0) + dirX * weapon.pushImpulse,
            y: (body.velocity?.y ?? 0) + dirY * weapon.pushImpulse,
          });
          body.isSleeping && this.scene.matter.body.setSleeping?.(body, false);
        }
      }
    }
    this.$.effects?.ring?.(beam.endX, beam.endY, {
      startScale: 0.2, endScale: 0.7, life: 120, alpha: 0.4, tint: 0x9fe8f5,
    });
  }

  clear() {
    for (const beam of this.active) {
      beam.graphics?.rect?.destroy();
      beam.graphics?.glow?.destroy();
    }
    this.active = [];
  }

  reset() {
    this.clear();
    this.stats = { fired: 0, hits: 0, cuts: 0 };
    this._sourceSeq = 0;
  }

  destroy() {
    this.clear();
    this.scene = null;
  }
}
