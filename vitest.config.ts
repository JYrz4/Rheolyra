import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/e2e/**'],
    // CPU-bound audit jobs should not run all simultaneously with the fixed
    // latency benchmark. Keep its absolute budget unchanged.
    maxWorkers: 2,
    testTimeout: 30000,
  },
});
