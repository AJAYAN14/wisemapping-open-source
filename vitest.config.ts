import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    fileParallelism: false,
    include: ['tests/**/*.test.ts'],
    exclude: ['frontend/**', 'node_modules/**', 'dist/**', '.vercel/**'],
  },
});
