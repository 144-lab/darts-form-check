# darts-form-check

ダーツフォーム解析Webアプリ（Phase 1 MVP）。動画はブラウザ内でのみ処理され、外部送信されません。

- React + TypeScript + Vite + Vitest + MediaPipe Tasks Vision（自前配置モデル/WASM）
- `npm test` / `npm run build`（dist + static-assets を public/ へ同期）
- Cloudflare Workers: `wrangler.jsonc` assets.directory = ./public
- `.github/workflows/deploy.yml` はオーナー管理（Museは変更しない）
