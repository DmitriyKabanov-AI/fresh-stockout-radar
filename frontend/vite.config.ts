import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Режим mock собирает интерфейс на синтетических данных, без бэкенда.
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  // При наличии ui.tsx и устаревшего ui.jsx выбираем актуальный TypeScript.
  resolve: { extensions: ['.mjs', '.mts', '.ts', '.tsx', '.js', '.jsx', '.json'] },
  // Tailwind 4 обрабатывается Vite-плагином; старый postcss.config.js не нужен.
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
    setupFiles: './tests/setup.tsx',
    include: ['tests/**/*.test.{ts,tsx}'],
    // Тесты предыдущей архитектуры исключены; новые тесты обнаруживаются автоматически.
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      'tests/errors.test.tsx',
      'tests/filters.test.tsx',
      'tests/motion.test.tsx',
      'tests/pages.test.tsx',
    ],
  },
}));
