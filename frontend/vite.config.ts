/// <reference types="vitest" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.API_PROXY_TARGET || 'http://localhost:8000';
  return {
    plugins: [react()],
    resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
    server: {
      port: 5173,
      // Dev proxy mirrors nginx: /api/* -> FastAPI without the /api prefix.
      proxy: { '/api': { target, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') } },
    },
    build: {
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: { manualChunks: { echarts: ['echarts', 'echarts-for-react'], vendor: ['react', 'react-dom', 'react-router-dom'] } },
      },
    },
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: ['./tests/setup.tsx'],
      css: false,
    },
  };
});
