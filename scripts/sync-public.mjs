// Sync Vite dist/ + static-assets/ (MediaPipe WASM/models) + _headers into public/.
import { cpSync, mkdirSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
// Ensure pose_landmarker_full.task (CI build-time download from official
// Google CDN; ~9.4MB, within Workers limits). Lite remains fallback.
const FULL = 'static-assets/models/pose_landmarker_full.task';
if (!existsSync(FULL) || statSync(FULL).size < 5_000_000) {
  try {
    const r = await fetch('https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task');
    if (r.ok) { mkdirSync('static-assets/models', { recursive: true });
      writeFileSync(FULL, Buffer.from(await r.arrayBuffer()));
      console.log('downloaded pose_landmarker_full.task', statSync(FULL).size); }
  } catch (e) { console.warn('full model download failed, lite fallback', e); }
}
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
