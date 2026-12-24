import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vite";

const MOCK_DIR = join(tmpdir(), "kotoemo-ui-mock");

/** 前のビルドを消す。Dropbox が消した直後のフォルダを掴んでいることがあり、Vite の消し方だと失敗するので、待って消し直す */
const clean = (dir: string) => ({
  name: "clean",
  apply: "build" as const,
  buildStart: () => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }),
});

// mock は、本体なしでブラウザだけで画面を確かめるためのビルド（scripts/ui-check.mjs）
export default defineConfig(({ mode }) => ({
  // Dropbox が node_modules の中のキャッシュを掴んで失敗するので、外に置く
  cacheDir: join(tmpdir(), "kotoemo-vite-cache"),
  plugins: [clean(join(mode === "mock" ? MOCK_DIR : "dist-ui", "assets"))],
  define: { __MOCK__: JSON.stringify(mode === "mock") },
  server: { port: 1437, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: {
    target: "chrome120",
    outDir: mode === "mock" ? MOCK_DIR : "dist-ui",
    emptyOutDir: false,
    // CSP で data: のフォントを許していないので、埋め込まずにファイルのまま出す
    assetsInlineLimit: 0,
  },
}));
