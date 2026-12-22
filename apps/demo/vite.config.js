import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const snapshot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../packages/yt-dlp-wasm/dist/snapshot.bin');

export default defineConfig({
  base: '/',
  // The library starts its own module worker, which pre-bundling would break
  optimizeDeps: { exclude: ['@project516/yt-dlp-wasm'] },
  worker: { format: 'es' },
  plugins: [{
    name: 'require-snapshot',
    buildStart() {
      if (!fs.existsSync(snapshot)) {
        this.error('The yt-dlp snapshot is missing. Run `pnpm build` in packages/yt-dlp-wasm first.');
      }
    },
  }],
});
