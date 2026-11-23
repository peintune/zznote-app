/**
 * renderer 的 Vite 配置（UI-01，ADR 0014）。
 *
 * 只负责 renderer；主进程 / preload / worker 仍由 esbuild 打包（scripts/build.mjs），
 * 因为它们是 CJS、带 Node 外部依赖，Vite 在这里没有优势。
 */

import vue from '@vitejs/plugin-vue';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.join(root, 'src/renderer'),
  // Electron 用 file:// 加载 dist，必须相对路径，不能用绝对 /assets。
  base: './',
  plugins: [vue()],
  build: {
    outDir: path.join(root, 'dist/renderer'),
    emptyOutDir: true,
    // 目标对齐 Electron 44 内置的 Chromium 152。
    target: 'chrome152',
    sourcemap: true,
    rollupOptions: {
      input: {
        app: path.join(root, 'src/renderer/index.html'),
        presentation: path.join(root, 'src/renderer/presentation.html'),
      },
    },
    // 应用是本地加载（file://），没有网络传输成本；单包 1.6MB / gzip 400KB 可接受。
    // Tiptap + ProseMirror + KaTeX + remark 都在这一包里，拆包对单页应用没有收益
    // （每次打开都从磁盘读，加载时间由磁盘决定而非包大小）。
    chunkSizeWarningLimit: 2000,
  },
  // 别名：@ 指向 renderer 源码，避免深层相对路径。
  resolve: {
    alias: {
      '@': path.join(root, 'src/renderer'),
    },
  },
});
