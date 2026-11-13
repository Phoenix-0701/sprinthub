import { defineConfig } from 'vitest/config';
import { nestTypescript } from './test/vitest-nest.js';

export default defineConfig({
  plugins: [nestTypescript()],
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.spec.ts'],
    setupFiles: ['./test/setup-env.ts'],
  },
});
