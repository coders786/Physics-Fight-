/**
 * DESTRUCTION MANAGER — owns every destructible block in the arena.
 *
 * Chunk 1 scope: block HP/chipping, damage routing, constraint metadata, and a
 * clean teardown. Chunk 2 extends the internals (fracture propagation, joint
 * stress, collapse chains) without changing this public surface:
 *
 *   registerConstraint(meta)         attach joint metadata to blocks
 *   damageBlock(block, amount, hit)  central damage entry point
 *   damageBlockAt(point, amount)     radius-free point damage helper
 *   getBlockByBody(body)
 *   batchQuery(rect)                 area-of-effect helper for explosions
 */
export class DestructionManager {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics, effects, audio }
    this.blocks = [];
    this.blockByBody = new Map();
    this.constraints = [];
    this.stats = { blocksDestroyed: 0, damageApplied: 0 };
    this._onBlockDestroyed = null;
  }

  init() {
    return this;
  }

  /** Called by ArenaManager after ArenaBuilder produces blocks. */
  registerBlocks(blocks) {
    this.clear();
    for (const block of blocks) {
      this.blocks.push(block);
      if (block.body) this.blockByBody.set(block.body.id, block);
      block.onDestroyed = (b) => {
        this.stats.blocksDestroyed += 1;
        this.blockByBody.delete(b.body?.id ?? -1);
        this._onBlockDestroyed?.(b);
      };
    }
    return this;
  }

  onBlockDestroyed(fn) {
    this._onBlockDestroyed = fn;
  }

  getBlockByBody(body) {
    return body ? this.blockByBody.get(body.id) ?? null : null;
  }

  /**
   * CHUNK 2 HOOK — register constraint metadata so collapse rules can evaluate
   * joint stress later. `meta` = { constraint, blockA, blockB, type }.
   */
  registerConstraint(meta) {
    if (!meta) return null;
    this.constraints.push(meta);
    return meta;
  }

  releaseConstraintsFor(block) {
    if (!block) return;
    const remaining = [];
    for (const meta of this.constraints) {
      const involved = meta.blockA === block || meta.blockB === block;
      if (involved) {
        try {
          if (meta.constraint) this.scene?.matter?.world?.removeConstraint?.(meta.constraint);
        } catch {
          /* already removed */
        }
      } else {
        remaining.push(meta);
      }
    }
    this.constraints = remaining;
  }

  /** Central block damage entry point (CHUNK 2 HOOK). */
  damageBlock(block, amount, hitPoint = null, sourceId = 'unknown') {
    if (!block || block.destroyed) return 0;
    const applied = block.damage(amount, hitPoint, sourceId);
    this.stats.damageApplied += applied;
    if (block.destroyed) this.releaseConstraintsFor(block);
    return applied;
  }

  /** Area helper used by explosions: damages every block whose bounds overlap. */
  damageInRadius(x, y, radius, amount, sourceId = 'explosion') {
    let total = 0;
    for (const block of this.blocks) {
      if (block.destroyed || !block.body) continue;
      const b = block.body.bounds;
      const nx = Math.max(b.min.x, Math.min(x, b.max.x));
      const ny = Math.max(b.min.y, Math.min(y, b.max.y));
      const dist = Math.hypot(nx - x, ny - y);
      if (dist > radius) continue;
      const falloff = 1 - dist / radius;
      total += this.damageBlock(block, amount * (0.35 + 0.65 * falloff), { x: nx, y: ny }, sourceId);
    }
    return total;
  }

  getAliveCount() {
    return this.blocks.reduce((acc, b) => acc + (b.destroyed ? 0 : 1), 0);
  }

  /** Remove and destroy everything. Called on arena teardown. */
  clear() {
    for (const block of this.blocks) {
      block.destroy();
    }
    this.blocks = [];
    this.blockByBody.clear();
    // Constraints are owned by Matter world; remove what we registered.
    for (const meta of this.constraints) {
      try {
        if (meta.constraint) this.scene?.matter?.world?.removeConstraint?.(meta.constraint);
      } catch {
        /* no-op */
      }
    }
    this.constraints = [];
    this.stats = { blocksDestroyed: 0, damageApplied: 0 };
  }

  reset() {
    this.clear();
  }

  destroy() {
    this.clear();
    this._onBlockDestroyed = null;
    this.scene = null;
  }
}
