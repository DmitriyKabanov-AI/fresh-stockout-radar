import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Режим mock собирает интерфейс на синтетических данных, без бэкенда.
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  resolve: { extensions: ['.mjs', '.mts', '.ts', '.tsx', '.js', '.jsx', '.json'] },
  css: { postcss: { plugins: [] } },
  define: { __MOCK__: JSON.stringify(mode === 'mock') },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.RADAR_API ?? 'http://127.0.0.1:18471',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  build: {
    // ECharts загружается только вместе со страницами, где есть графики.
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks: { react: ['react', 'react-dom', 'react-router-dom'], motion: ['framer-motion'] },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    setupFiles: './tests/setup.tsx',
    include: ['tests/**/*.test.{ts,tsx}'],
  },
}));
