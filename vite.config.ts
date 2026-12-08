import { execSync } from 'node:child_process';
import { defineConfig, type Plugin } from 'vite';

/** Short commit of the checkout, baked into the bundle as `__COMMIT__`. */
function currentCommit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'dev';
  }
}

/**
 * Preview panes can lose the HMR websocket (sandboxed iframe, proxy), which
 * silently leaves an old build on screen for the whole session — you edit, the
 * page never updates. This exposes a tiny stamp over plain HTTP so the client
 * can poll it and reload itself when the server's files change.
 */
function liveReloadWatchdog(): Plugin {
  return {
    name: 'arena-live-reload',
    apply: 'serve',
    configureServer(server) {
      let stamp = Date.now().toString(36);
      const bump = (file: string) => {
        if (!/\.(ts|tsx|css|html|json)$/.test(file)) return;
        stamp = `${Date.now().toString(36)}`;
      };
      server.watcher.on('change', bump);
      server.watcher.on('add', bump);
      server.watcher.on('unlink', bump);
      server.middlewares.use('/__build', (_req, res) => {
        res.setHeader('Cache-Control', 'no-store, max-age=0');
        res.setHeader('Content-Type', 'text/plain');
        res.end(stamp);
      });
    },
  };
}

export default defineConfig({
  define: {
    __COMMIT__: JSON.stringify(currentCommit()),
  },
  plugins: [liveReloadWatchdog()],
  server: {
    port: 3000,
    host: true,
    allowedHosts: true,
    hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
  },
  preview: {
    port: 3000,
    host: true,
    allowedHosts: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
