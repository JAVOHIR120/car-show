import { defineConfig } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Dev-only endpoint: the page POSTs a PNG and it is written to ./_snaps so renders can be
// inspected at full resolution (the browser pane's own screenshots are scaled).
function snapPlugin() {
  return {
    name: 'dev-snap',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__snap', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        const url = new URL(req.url, 'http://localhost');
        const name = (url.searchParams.get('name') || 'snap').replace(/[^a-z0-9_-]/gi, '_');
        const ext = ['png', 'json', 'bin'].includes(url.searchParams.get('ext')) ? url.searchParams.get('ext') : 'png';
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const dir = join(server.config.root, '_snaps');
          mkdirSync(dir, { recursive: true });
          const file = join(dir, `${name}.${ext}`);
          writeFileSync(file, Buffer.concat(chunks));
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ file }));
        });
      });
    },
  };
}

export default defineConfig({
  // Relative addresses in the build: it runs from a domain root and from a sub-folder alike
  // (GitHub Pages serves it at /<repository>/). Files from public/ go through src/assetUrl.js.
  base: './',
  plugins: [snapPlugin()],
  server: { port: 5173, strictPort: true, host: '127.0.0.1' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
  },
});
