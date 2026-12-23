import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Build to dist/; scripts/sync-public.mjs copies dist + static-assets into public/
// (public/ is the committed Cloudflare Workers assets directory).
export default defineConfig({
  plugins: [react()],
  publicDir: false,
  build: { outDir: 'dist', assetsInlineLimit: 0 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
