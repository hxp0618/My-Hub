import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  plugins: [react(), tsconfigPaths()],
  test: {
    globals: true,
    environment: 'jsdom',
    environmentOptions: {
      jsdom: {
        url: 'http://localhost/',
      },
    },
    setupFiles: ['./src/__tests__/setup.ts'],
    include: ['src/**/*.{test,spec,property.test}.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'html', 'lcov'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/__tests__/**',
        'src/**/*.d.ts',
        // 页面入口只做挂载，不含可测逻辑
        'src/pages/**/index.tsx',
        'src/pages/devtools/index.ts',
      ],
      // 覆盖率门禁：按 2026-07 基线（S 50.1 / B 45.7 / F 41.4 / L 50.9）下调约 2 点，
      // 防止覆盖率回退；基线提升后应同步上调。
      thresholds: {
        lines: 48,
        functions: 39,
        branches: 43,
        statements: 48,
      },
    },
  },
});
