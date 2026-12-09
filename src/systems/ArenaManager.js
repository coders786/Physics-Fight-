import { ARENA_DEFINITIONS, getArenaDef } from '../arenas/ArenaDefinitions.js';
import { ArenaBuilder } from '../arenas/ArenaBuilder.js';
import { ShuffleBag, createRng } from '../utils/RandomUtils.js';
import { matchState } from '../config/matchConfig.js';

/**
 * ARENA MANAGER — shuffled, non-repeating arena queue + build/teardown.
 *
 * Rotation guarantee: a ShuffleBag yields every arena once per cycle and never
 * repeats the previous cycle's last arena back-to-back. With three arenas in
 * Chunk 1 that means AR-01 → AR-02 → AR-03 → (AR-01, AR-03 shuffled)... which
 * is the fastest possible variety without violating the non-repeat rule.
 */
export class ArenaManager {
  constructor(scene, deps) {
    this.scene = scene;
    this.$ = deps; // { physics, effects, audio, destruction }
    this.builder = new ArenaBuilder(scene, deps);
    this.rng = createRng(Date.now() & 0xffffffff);
    this.bag = new ShuffleBag(
      ARENA_DEFINITIONS.map((a) => a.id),
      { rng: this.rng, repeatGuard: true },
    );
    this.current = null;
    this.loadedCount = 0;
    this._currentDef = null;
  }

  init() {
    this.builder.init();
    return this;
  }

  /** Next arena in the shuffled rotation. */
  nextDef() {
    const id = this.bag.next() ?? ARENA_DEFINITIONS[0].id;
    return getArenaDef(id);
  }

  /** All arena definitions, in declaration order (dev overlay arena jump). */
  definitions() {
    return ARENA_DEFINITIONS;
  }

  /** Peek without consuming (used for the pre-load placard). */
  peekDef() {
    return this._currentDef ?? getArenaDef(ARENA_DEFINITIONS[0].id);
  }

  /**
   * Build the next arena and return the instance. Automatically tears down the
   * previous instance first, so at most ONE arena exists at any time.
   */
  loadNext() {
    this.clear();
    const def = this.nextDef();
    this._currentDef = def;
    this.current = this.builder.build(def);
    this.loadedCount += 1;
    matchState.arenaHistory.push(def.id);
    return this.current;
  }

  /** Build a specific arena id (used by QA/tests and future arena select). */
  load(id) {
    this.clear();
    const def = getArenaDef(id);
    this._currentDef = def;
    this.current = this.builder.build(def);
    this.loadedCount += 1;
    matchState.arenaHistory.push(def.id);
    return this.current;
  }

  get currentDef() {
    return this._currentDef;
  }

  /** Tear down the active arena and every body it owns. */
  clear() {
    if (this.current) {
      this.current.teardown();
      this.current = null;
    }
    this._currentDef = null;
  }

  reset() {
    this.clear();
    this.bag.reset();
    this.loadedCount = 0;
  }

  destroy() {
    this.clear();
    this.builder = null;
    this.scene = null;
  }
}
