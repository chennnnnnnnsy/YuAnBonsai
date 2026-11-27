import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// Tauri 期望前端固定跑在 1420 端口，且不要清屏（否则会吞掉 cargo 的输出）。
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      // src-tauri 由 cargo 自己 watch，避免 vite 重复触发。
      ignored: ['**/src-tauri/**'],
    },
  },
  build: {
    // macOS 上 Tauri 使用 WKWebView，Safari 13+ 已支持 ES2020。
    target: 'es2020',
    sourcemap: false,
  },
});
