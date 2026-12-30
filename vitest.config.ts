import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
    // The bot searches take 1.5 s on a laptop and up to 6 s on a busy runner.
    testTimeout: 30_000,
  },
})
