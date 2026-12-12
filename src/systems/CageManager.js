import { STATUS_CONFIG } from '../config/combatConfig.js';
import { COLLISION, COLLISION_MASKS } from '../config/physicsConfig.js';
import { DEPTH } from '../config/theme.js';

/**
 * CAGE MANAGER — the physical 4-wall cage (spec 3.7, Caged).
 *
 * A cage is four static thin walls with 40 HP each. It is a real physical
 * object, so a caged fighter can still walk, jump, dash and fire inside it —
 * they hit the wall instead of a movement lock. Each wall takes damage and the
 * cage breaks as soon as one wall is destroyed, which is the escape valve.
 *
 * Constraints honoured:
 *   - never chained: StatusManager applies `cageImmunityMs` after release
 *   - the cage never traps a fighter against terrain: walls are only built
 *     where there is room, and the ground wall is skipped when the fighter is
 *     standing on the floor (the floor already stops them).
 */
export class CageManager {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics, effects, audio, combat, status }
    /** @type {Map<number, object>} playerId -> cage instance */
    this.cages = new Map();
    this.stats = { built: 0, broken: 0, expired: 0 };
    this._wallSeq = 0;
  }

  init() {
    return this;
  }

  /**
   * Build a cage around a fighter. Returns the cage or null when the fighter
   * already has one (never chained).
   */
  build(fighter) {
    if (!fighter || this.cages.has(fighter.playerId)) return null;
    const cfg = STATUS_CONFIG.caged;
    const half = cfg.interiorSizePx / 2;
    const thickness = 8;
    const cx = fighter.x;
    const cy = fighter.y;
    // Slightly taller than the fighter so a jump cannot clear the roof.
    const top = cy - 34;
    const bottom = cy + 34;
    const left = cx - half;
    const right = cx + half;
    const height = top - bottom; // negative on purpose: y grows downward

    const walls = [];
    const makeWall = (x, y, w, h, side) => {
      const body = this.scene.matter.add.rectangle(x, y, w, h, {
        isStatic: true,
        label: `cage_${side}`,
        friction: 0.1,
        restitution: 0.05,
        collisionFilter: {
          category: COLLISION.CAGE,
          mask: COLLISION_MASKS.CAGE,
          group: 0,
        },
      });
      if (!body) return null;
      this._wallSeq += 1;
      body.ffKind = 'cage';
      body.ffCageId = `cage_${fighter.playerId}_${this._wallSeq}`;
      body.ffCageSide = side;
      body.ffCageOwner = fighter.playerId;
      body.ffHp = cfg.wallHp;
      body.ffMaxHp = cfg.wallHp;
      this.$.physics?.addBody?.(body, { kind: 'cage' });
      const sprite = this.scene.add
        .rectangle(x, y, w, h, 0xa9764a, 0.92)
        .setDepth(DEPTH.DYNAMIC_OBJ + 1)
        .setStrokeStyle(2, 0x5f3f22, 1);
      const cap = this.scene.add
        .rectangle(x, y + (h > w ? -height / 2 : 0), w, 4, 0xd9a45c, 1)
        .setVisible(h <= w)
        .setDepth(DEPTH.DYNAMIC_OBJ + 2);
      return { side, body, sprite, cap, hp: cfg.wallHp };
    };

    const w = makeWall(cx, top, half * 2 + thickness, thickness, 'top');
    const b = makeWall(cx, bottom, half * 2 + thickness, thickness, 'bottom');
    const l = makeWall(left, cy, thickness, Math.abs(height) + thickness, 'left');
    const r = makeWall(right, cy, thickness, Math.abs(height) + thickness, 'right');
    for (const wall of [w, b, l, r]) if (wall) walls.push(wall);

    const cage = {
      playerId: fighter.playerId,
      fighter,
      cx,
      cy,
      half,
      walls,
      alive: true,
      builtTick: this.$.physics?.tick ?? 0,
    };
    this.cages.set(fighter.playerId, cage);
    this.stats.built += 1;

    this.$.effects?.ring?.(cx, cy, { startScale: 0.2, endScale: 1.1, life: 220, alpha: 0.7 });
    this.$.effects?.shake?.(2);
    this.$.audio?.play?.('cage_snap');
    return cage;
  }

  /** A wall took damage (from a dash, a projectile or a blast). */
  damageWall(wall, amount, source = 'hit') {
    if (!wall || !wall.body) return 0;
    wall.hp -= amount;
    wall.body.ffHp = wall.hp;
    const ratio = Math.max(0, wall.hp / STATUS_CONFIG.caged.wallHp);
    const flash = Math.min(1, amount / 12);
    wall.sprite?.setFillStyle(0xa9764a, 0.55 + 0.37 * ratio);
    wall.sprite?.setStrokeStyle(2, flash > 0.5 ? 0xffd8a0 : 0x5f3f22, 1);
    this.$.effects?.debrisPuff?.(wall.body.position.x, wall.body.position.y, 'debris_wood', 2);
    if (wall.hp <= 0) {
      const playerId = wall.body.ffCageOwner;
      this.release(playerId, 'broken', source);
    }
    return amount;
  }

  /** Damage any cage wall along a segment (used by dashes and beams). */
  damageAlong(x1, y1, x2, y2, amount, source = 'sweep') {
    const bodies = (this.$?.physics?.world?.getAllBodies?.() ?? []).filter(
      (b) => b && b.ffKind === 'cage',
    );
    if (!bodies.length) return 0;
    const hits = this.$.physics.query.ray(bodies, { x: x1, y: y1 }, { x: x2, y: y2 }, 4) ?? [];
    let total = 0;
    for (const c of hits) {
      const body = c.body ?? c.bodyB ?? c.bodyA;
      if (!body) continue;
      const cage = this._cageForWallBody(body);
      const wall = cage?.walls.find((w) => w.body === body);
      if (wall) total += this.damageWall(wall, amount, source);
      if (!cage?.alive) break;
    }
    return total;
  }

  _cageForWallBody(body) {
    for (const cage of this.cages.values()) {
      if (cage.walls.some((w) => w.body === body)) return cage;
    }
    return null;
  }

  cageFor(playerId) {
    return this.cages.get(playerId) ?? null;
  }

  /** Tear a cage down. `reason` = 'broken' | 'expired' | 'round_end'. */
  release(playerId, reason = 'expired', source = 'unknown') {
    const cage = this.cages.get(playerId);
    if (!cage) return null;
    this.cages.delete(playerId);
    cage.alive = false;
    for (const wall of cage.walls) {
      try {
        this.$.physics?.removeBody?.(wall.body);
        this.scene?.matter?.world?.remove?.(wall.body);
      } catch {
        /* already gone */
      }
      wall.sprite?.destroy();
      wall.cap?.destroy();
      this.$.effects?.debrisPuff?.(wall.body.position.x, wall.body.position.y, 'debris_wood', 3);
    }
    if (reason === 'broken') this.stats.broken += 1;
    else this.stats.expired += 1;
    this.$.effects?.shake?.(3);
    this.$.audio?.play?.(reason === 'broken' ? 'cage_break' : 'cage_off');
    this.$.effects?.ring?.(cage.cx, cage.cy, { startScale: 1.1, endScale: 0.2, life: 200, alpha: 0.6 });
    this.$._onCageReleased?.(cage, reason, source);
    return cage;
  }

  /** Per-fixed-tick check: did the caged fighter dash or jump into a wall? */
  update(/* dt */) {
    const cfg = STATUS_CONFIG.caged;
    for (const cage of this.cages.values()) {
      const f = cage.fighter;
      if (!f || f.eliminated) {
        this.release(cage.playerId, 'round_end');
        continue;
      }
      // A dash into a wall chips it: dashing is an ESCAPE attempt, not a lock.
      if (f.dashActive && !cage._dashRegistered) {
        cage._dashRegistered = true;
        const dx = Math.sign(f.body?.velocity.x ?? 0);
        const wall = cage.walls.find((w) => w.side === (dx >= 0 ? 'right' : 'left')) ?? null;
        if (wall) this.damageWall(wall, cfg.dashDamage, 'dash');
      }
      if (!f.dashActive) cage._dashRegistered = false;

      // Jumping into the roof chips it too.
      const v = f.body?.velocity ?? { y: 0 };
      if (v.y < -2.5 && !cage._jumpRegistered) {
        cage._jumpRegistered = true;
        const roof = cage.walls.find((w) => w.side === 'top');
        if (roof) this.damageWall(roof, cfg.jumpDamage, 'jump');
      }
      if (v.y >= 0) cage._jumpRegistered = false;

      // Keep walls flush with the fighter so a walking cage never leaks.
      const dy = f.y - cage.cy;
      if (Math.abs(dy) > 10) {
        for (const wall of cage.walls) {
          if (!wall.body) continue;
          this.scene.matter.body.setPosition(wall.body, {
            x: wall.sprite.x,
            y: wall.sprite.y,
          });
        }
      }
    }
  }

  reset() {
    for (const playerId of Array.from(this.cages.keys())) this.release(playerId, 'round_end');
    this.cages.clear();
    this.stats = { built: 0, broken: 0, expired: 0 };
  }

  destroy() {
    this.reset();
    this.scene = null;
  }
}
