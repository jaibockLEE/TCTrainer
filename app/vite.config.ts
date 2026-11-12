/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  resolve: {
    // Code shared with the Worker (../shared): '@shared' is its index, '@shared/merge', '@shared/pages', ... its files.
    alias: [
      { find: /^@shared$/, replacement: fileURLToPath(new URL('../shared/index.ts', import.meta.url)) },
      { find: /^@shared\//, replacement: fileURLToPath(new URL('../shared/', import.meta.url)) },
    ],
  },
  build: {
    // TCT_SOURCEMAP=1: write .map files next to the bundle (not referenced by it) for the suite map recording
    // (e2e/lib/coverage.mjs). Production builds have none.
    sourcemap: process.env.TCT_SOURCEMAP ? 'hidden' : false,
  },
  test: {
    // Several suites sweep every study word or build dozens of lesson plans (5-7 s on a busy machine),
    // which tripped the 5 s default whenever agents or builds ran alongside.
    testTimeout: 30_000,
  },
  define: {
    // Shown in Settings so students can tell which version they have.
    __BUILD_ID__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ')),
  },
  plugins: [
    react(),
    VitePWA({
      // Our own service worker (src/sw.ts): download progress and an "Update now" prompt.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectRegister: false,
      includeAssets: ['favicon.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'TC Trainer',
        short_name: 'TC Trainer',
        description: 'Traditional Chinese (Taiwan Mandarin) vocabulary practice with spaced repetition',
        lang: 'en',
        start_url: '.',
        display: 'standalone',
        background_color: '#f6f4ef',
        theme_color: '#b3261e',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      injectManifest: {
        // The app itself. Each book's audio and stroke data are downloaded
        // separately, only for the books a student chooses (public/books.json).
        globPatterns: ['**/*.{js,css,html,png,svg}', '*.json', 'audio/*.json', 'lessons/index.json'],
        // Never precache the Help videos, captions, posters or PDFs (public/help/): they are big, optional and fetched on demand.
        // Nor the Camera tool's reader and dictionary (public/ocr/, public/cedict/): ~7 MB, fetched only by people who use it and
        // then kept by the service worker's own cache (src/sw.ts, tools-media-v1).
        globIgnores: ['help/**', 'ocr/**', 'cedict/**', 'handwriting/**'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        // A classic script, which every browser accepts as a service worker.
        rollupFormat: 'iife',
      },
    }),
  ],
})
