import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
    coverage: { provider: 'v8', include: ['src/**/*.ts'], thresholds: { statements: 90 } },
    // The bot searches take 1.5 s on a laptop and up to 6 s on a busy runner.
    testTimeout: 30_000,
  },
})
