// Sync Vite dist/ + static-assets/ (MediaPipe WASM/models) + _headers into public/.
import { cpSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
rmSync('public', { recursive: true, force: true });
mkdirSync('public', { recursive: true });
cpSync('dist', 'public', { recursive: true });
if (existsSync('static-assets')) cpSync('static-assets', 'public', { recursive: true });
writeFileSync('public/_headers', [
  '/*.wasm', '  Cache-Control: public, max-age=31536000, immutable', '',
  '/wasm/*', '  Cache-Control: public, max-age=31536000, immutable', '',
  '/models/*', '  Cache-Control: public, max-age=31536000, immutable', '',
  '/index.html', '  Cache-Control: no-cache', '',
  '/', '  Cache-Control: no-cache', '',
].join('\n'));
console.log('public/ synced');
