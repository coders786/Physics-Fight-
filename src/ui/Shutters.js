/**
 * SHUTTERS — the canonical module path for the blast-door transition.
 *
 * The implementation lives in ShutterTransition.js, which predates this file and
 * is already imported by EffectsManager and four scenes. Chunk 1's folder tree
 * names this module `ui/Shutters.js`, so that path is the public entry point from
 * here on; keeping both would mean two shutter geometries drifting apart, which
 * is precisely the kind of duplication that produces a visible seam when a
 * round transition and a scene transition overlap.
 *
 * Import from this module. Only this file may import ShutterTransition.js.
 */
export { ShutterTransition, ShutterTransition as Shutters } from './ShutterTransition.js';
export { ShutterTransition as default } from './ShutterTransition.js';
