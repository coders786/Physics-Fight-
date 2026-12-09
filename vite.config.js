import { defineConfig } from 'vite';

/**
 * PHYSICS FIGHT — Vite configuration.
 *
 * The project intentionally ships as plain ES modules (no transpile step).
 * Phaser 4.2.1 resolves through its `exports.import` entry (dist/phaser.esm.js),
 * which bundles Matter.js. We never reference phaser-arcade-physics builds.
 */
export default defineConfig({
  base: './',
  server: {
    port: 3000,
    host: '0.0.0.0',
    // The ephemeral preview host must be allowed through Vite's host check.
    allowedHosts: true,
    hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
  },
  preview: {
    port: 3000,
    host: '0.0.0.0',
    allowedHosts: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 2400,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/phaser')) return 'phaser';
          return undefined;
        },
      },
    },
  },
  optimizeDeps: {
    include: ['phaser'],
  },
});
