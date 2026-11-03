import { defineConfig } from 'vitest/config'

// Root suite: the Worker (worker/**) and the code shared with the app (shared/**). The app has its own suite (app/vite.config.ts).
export default defineConfig({
  test: {
    include: ['worker/**/*.test.ts', 'shared/**/*.test.ts', 'scripts/**/*.test.mjs'],
    testTimeout: 30_000,
  },
})
